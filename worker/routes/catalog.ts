import type { Handler } from "../shared/types";
import { json, EDGE_TTL } from "../shared/http";
import { methodForGroup } from "../shared/constants";
import { parseVersionFromDirname } from "../backfill/parse";

interface JoinedRow {
  id: string;
  xrel_key: string | null;
  title: string;
  appid: number | null;
  year: number | null;
  released: string | null;
  developer: string | null;
  publisher: string | null;
  genres: string | null;
  tags: string | null;
  former_tags: string | null;
  denuvo_removed_at: number | null;
  denuvo_removed_kind: string | null;
  denuvo_removed_source: string | null;
  denuvo_removed_url: string | null;
  denuvo_conflict: number | null;
  current_build: number | null;
  current_build_updated_at: number | null;
  desc: string | null;
  fact: string | null;
  metacritic: number | null;
  source_name: string | null;
  source_url: string | null;
  header: string | null;
  accent_color_primary: string | null;
  accent_color_secondary: string | null;
  updated_at: number;
  rid: number;
  last_release_ts: number | null;
  rel_method: string | null;
  rel_group_name: string | null;
  rel_build: number | null;
  rel_version: string | null;
  rel_date: string | null;
  rel_ts: number | null;
  rel_note: string | null;
  rel_xrel_id: string | null;
  rel_link_href: string | null;
  rel_is_repack: number | null;
  rel_is_anonymous: number | null;
  rel_update_count: number | null;
  rel_first_seen_date: string | null;
  rel_first_seen_build: number | null;
  rel_first_seen_ts: number | null;
  rel_first_seen_verified: number | null;
}

const DEFAULT_PER_PAGE = 200;
const MAX_PER_PAGE = 500;

/* Straight read from D1 -- replaces the client-side multi-page xREL crawl
   useLiveCatalog.ts used to do (see orlaz-phase3-database.md section 4).
   Deliberately short cache TTL, not the 900s every xREL route in this
   codebase defaults to: D1 reads are cheap and fast, and this data is
   already only as fresh as the last cron sync (every 15 minutes for
   steady-state, or the backfill's own 2-minute tick while it's still
   running) -- stacking another long cache on top would double the real
   staleness, the exact bug already fixed once on the P2P group route (see
   that file's own history). 30s here just absorbs bursts of repeat
   requests (e.g. a page's own multiple loadMore calls in quick
   succession), not a meaningful staleness window on its own. */
const MAXAGE = 30;
// Browsers keep the 30s above; Cloudflare's edge holds each page for EDGE_TTL.
// Without that, every visitor's full catalog load went to D1 (~32k rows read
// each at 2,500 games, so ~150 visits alone used up the 5M/day free tier).

/* FIX (confirmed live): the first version of this route paginated games
   with LIMIT/OFFSET, then fetched their releases with a second query using
   a dynamically-built `WHERE game_id IN (?,?,?,...)` -- one bound
   parameter per game on the page. That silently broke for any per_page
   over ~100 (confirmed live: per_page=100 worked, 101 didn't) -- D1 caps
   bound parameters per statement well under SQLite's own classic 999
   limit, and the query throwing got swallowed by this handler's own
   try/catch, returning an honest-looking-but-wrong empty page instead of
   an error. A single query joining games to releases (LIMIT/OFFSET on a
   subquery, so pagination still only binds 2 parameters no matter how
   many releases a page's games have between them) sidesteps the limit
   entirely instead of needing a lower page-size cap that could break
   again the next time a game accumulates enough releases. */
/* Ordered by last_release_ts (real crack recency), NOT updated_at -- see
   migrations/0014 for the confirmed-live bug that caused: updated_at is a
   cron bookkeeping timestamp, and refreshStale.ts bumping the oldest rows
   was promoting 2018-era cracks above yesterday's releases on the homepage.
   Indexed, so this ORDER BY still reads only the LIMIT'd rows. */
const joined = (source: string): string => `
  SELECT g.*, r.method as rel_method, r.group_name as rel_group_name, r.build as rel_build,
    r.version as rel_version, r.date as rel_date, r.ts as rel_ts, r.note as rel_note,
    r.xrel_id as rel_xrel_id, r.link_href as rel_link_href, r.is_repack as rel_is_repack,
    r.is_anonymous as rel_is_anonymous, r.update_count as rel_update_count,
    r.first_seen_date as rel_first_seen_date, r.first_seen_build as rel_first_seen_build,
    r.first_seen_ts as rel_first_seen_ts, r.first_seen_verified as rel_first_seen_verified
  FROM (${source}) g
  LEFT JOIN releases r ON r.game_id = g.id
  ORDER BY g.last_release_ts DESC, g.rid DESC, r.ts DESC
`;
const ORDER = "ORDER BY last_release_ts DESC, rowid DESC";
const BY_OFFSET = joined(`SELECT rowid as rid, * FROM games ${ORDER} LIMIT ? OFFSET ?`);
/* Cursor paging: OFFSET reads (and bills) every row it skips, which at ~5,700
   games was about half the cost of a full catalog load. `next` is
   "<last_release_ts>_<rowid>" of the page's last game, with an empty ts once
   inside the games that have no release (NULL sorts last under DESC). */
const AFTER_DATED = joined(`SELECT rowid as rid, * FROM games WHERE last_release_ts <= ? AND (last_release_ts < ? OR rowid < ?) ${ORDER} LIMIT ?`);
const AFTER_UNDATED = joined("SELECT rowid as rid, * FROM games WHERE last_release_ts IS NULL AND rowid < ? ORDER BY rowid DESC LIMIT ?");
const MAX_ROWID = Number.MAX_SAFE_INTEGER;

async function rowsAfter(db: D1Database, cursor: string, limit: number): Promise<JoinedRow[]> {
  const [ts, rid] = cursor.split("_");
  const undated = async (before: number, n: number): Promise<JoinedRow[]> =>
    (await db.prepare(AFTER_UNDATED).bind(before, n).all<JoinedRow>()).results || [];
  if (ts === "") return undated(Number(rid), limit);
  const dated = (await db.prepare(AFTER_DATED).bind(Number(ts), Number(ts), Number(rid), limit).all<JoinedRow>()).results || [];
  const got = new Set(dated.map((r) => r.id)).size;
  return got < limit ? [...dated, ...(await undated(MAX_ROWID, limit - got))] : dated;
}

export const handleCatalog: Handler = async ({ request, env }) => {
  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get("page") || "1") || 1);
  const perPage = Math.min(MAX_PER_PAGE, Math.max(1, Number(url.searchParams.get("per_page") || DEFAULT_PER_PAGE) || DEFAULT_PER_PAGE));
  const offset = (page - 1) * perPage;
  const cursor = url.searchParams.get("cursor");
  if (cursor !== null && !/^\d*_\d+$/.test(cursor)) return json({ error: "bad cursor" }, 0, 400);

  try {
    const [totalRow, rows] = await Promise.all([
      // COUNT(*) scans every row, so only page 1 pays for it.
      page === 1 && cursor === null ? env.orlaz_catalog.prepare("SELECT COUNT(*) as n FROM games").first<{ n: number }>() : null,
      cursor !== null
        ? rowsAfter(env.orlaz_catalog, cursor, perPage + 1)
        : env.orlaz_catalog.prepare(BY_OFFSET).bind(perPage + 1, offset).all<JoinedRow>().then((r) => r.results || []),
    ]);

    const total = totalRow?.n;
    const byGame = new Map<string, { row: JoinedRow; releases: JoinedRow[] }>();
    const order: string[] = [];
    for (const row of rows) {
      let entry = byGame.get(row.id);
      if (!entry) {
        entry = { row, releases: [] };
        byGame.set(row.id, entry);
        order.push(row.id);
      }
      if (row.rel_group_name) entry.releases.push(row);
    }

    // One game more than asked for was fetched, purely to know if there's a next page.
    const hasMore = order.length > perPage;
    const last = hasMore ? byGame.get(order[perPage - 1])!.row : null;
    const next = last ? `${last.last_release_ts ?? ""}_${last.rid}` : undefined;
    const games = order.slice(0, perPage).map((id) => {
      const { row: g, releases } = byGame.get(id)!;
      return {
        id: g.id,
        xrelKey: g.xrel_key || undefined,
        title: g.title,
        appid: g.appid,
        header: g.header || undefined,
        accentColorPrimary: g.accent_color_primary || undefined,
        accentColorSecondary: g.accent_color_secondary || undefined,
        year: g.year,
        released: g.released || "",
        developer: g.developer || "",
        publisher: g.publisher || "",
        genres: g.genres ? JSON.parse(g.genres) : [],
        tags: g.tags ? JSON.parse(g.tags) : [],
        formerTags: g.former_tags ? JSON.parse(g.former_tags) : [],
        // Denuvo removal facts (worker/backfill/denuvoDecision.ts) -- only set when a real
        // source decided it; absent otherwise, never a guessed date.
        denuvoRemovedAt: g.denuvo_removed_at ?? null,
        denuvoRemovedKind: g.denuvo_removed_kind === "sourced" || g.denuvo_removed_kind === "detected" ? g.denuvo_removed_kind : null,
        denuvoRemovedSource: g.denuvo_removed_source ?? null,
        denuvoRemovedUrl: g.denuvo_removed_url ?? null,
        denuvoConflict: !!g.denuvo_conflict,
        currentBuild: g.current_build ?? 0,
        currentBuildUpdatedAt: g.current_build_updated_at ?? null,
        // desc deliberately omitted here (PERF: confirmed live, ~690 chars
        // average per game -- across the ~2000-game full background sync
        // useLiveCatalog.ts does on every page load, that's over a megabyte
        // of description text nothing on any grid/list/directory page
        // actually reads, only GameDetail's single active Overview tab
        // does. Left undefined (not "") so GameDetail can tell "not fetched
        // yet" apart from "genuinely no description" and lazy-fetch it once,
        // for just that one game, via /api/catalog/game -- see
        // worker/routes/catalogGame.ts and GameDetail.tsx's own comment.
        fact: g.fact || "",
        dlc: [],
        metacritic: g.metacritic ?? undefined,
        source: { name: g.source_name || "xREL", url: g.source_url || "https://www.xrel.to/" },
        releases: releases.map((r) => ({
          // Derived from the group, not trusted from the stored column: that
          // column is frozen at first insert (UPSERT_RELEASE_SQL only rewrites
          // a row when its ts advances), so reclassifying a group -- ARTiFACT
          // was added as hypervisor after its first release had already been
          // written as "trad" -- would otherwise never reach existing rows.
          // methodForGroup is what wrote the column in the first place, so
          // this changes nothing for any group whose classification hasn't.
          method: r.rel_group_name ? methodForGroup(r.rel_group_name) : (r.rel_method as "hv" | "trad"),
          label: r.rel_method === "hv" ? "Hypervisor" : "Traditional",
          group: r.rel_group_name as string,
          build: r.rel_build,
          // Re-derived from the stored dirname so rows written under the old
          // dots-to-spaces rule ("Build 1436 28") read correctly with no migration.
          version: (r.rel_note ? parseVersionFromDirname(r.rel_note) : "") || r.rel_version || "",
          date: r.rel_date || "",
          ts: r.rel_ts || 0,
          note: r.rel_note || "",
          xrelId: r.rel_xrel_id || undefined,
          link_href: r.rel_link_href || undefined,
          isRepack: !!r.rel_is_repack,
          isAnonymous: !!r.rel_is_anonymous,
          updateCount: r.rel_update_count || 1,
          firstSeenDate: r.rel_first_seen_date || undefined,
          firstSeenBuild: r.rel_first_seen_build,
          firstSeenTs: r.rel_first_seen_ts || undefined,
          // null only for a row written before migrations/0005 ran and not
          // yet backfilled by it (that migration's own UPDATE statement
          // gives every existing row a real 0/1 the moment it runs) --
          // treat that narrow window the same as "not yet confirmed"
          // rather than assuming true, so crackTimingLabel never shows a
          // confident day-count it can't actually stand behind.
          firstSeenVerified: r.rel_first_seen_verified == null ? false : !!r.rel_first_seen_verified,
        })),
      };
    });

    return json({ games, total, hasMore, next }, MAXAGE, 200, games.length ? EDGE_TTL : 0);
  } catch {
    // Migrations not applied yet, or D1 genuinely unreachable -- an honest
    // "nothing here yet" empty page, not a 500. useLiveCatalog.ts falls
    // back to the bundled seed catalog when this comes back empty, same as
    // it already does for any other catalog-fetch failure.
    return json({ games: [], total: 0, hasMore: false }, 5);
  }
};
