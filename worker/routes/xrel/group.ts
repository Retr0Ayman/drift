import { starredGroupId } from "../../shared/constants";
import { handleXrelP2PGroup } from "./p2pGroup";
import type { Handler } from "../../shared/types";
import { json, enc } from "../../shared/http";
import { normalizeP2P, type RawXrelRelease } from "../../shared/xrel";
import { fetchWithRetry } from "../../shared/fetchRetry";

interface SearchReleasesResponse {
  results?: RawXrelRelease[];
  p2p_results?: RawXrelRelease[];
}

const MAX_PAGES = 20;

/* Root cause of "DenuvOwO/voices38 missing from Groups entirely": xREL has no
   way to browse P2P releases by category or by group -- confirmed live: p2p=1
   and group_name= are silently ignored on both release/browse_category.json
   and release/latest.json, and neither p2p/latest.json nor
   p2p/browse_category.json exist (404). The only endpoint that ever returns
   p2p_results is search/releases.json?q=<term>, which searches by term, not by
   group. This works around that by searching for the group's own name (P2P
   dirnames end in "-<GroupName>", e.g. "Deathloop-DenuvOwO") and then hard-
   filtering the response to an exact, case-insensitive group-name match so an
   unrelated title that happens to contain the same text can't leak in.
   Verified live: ?name=DenuvOwO returns Borderlands 4, Monster Hunter Wilds,
   Deathloop, Black Myth: Wukong, Mafia: The Old Country, etc.; ?name=voices38
   returns Atomic Heart, Hogwarts Legacy, Dead Space (2023), etc.

   Pagination is defensive, not confirmed working: repeated isolated live
   tests (page=1 vs page=2, per_page=10/100/500, start=, offset=, sort=) all
   returned byte-identical responses -- search/releases.json does not
   currently honor any pagination parameter tried, has no pagination object
   in its response to detect this from, and xREL's own docs are bot-blocked
   (403) to check for an undocumented one. So rather than trust that and loop
   MAX_PAGES times regardless, this keeps requesting further pages only as
   long as each one actually contains a release id not already seen, and
   stops the instant a page adds nothing new -- 2 requests in practice today
   (page 2 repeats page 1), but starts paginating for real with zero code
   changes if xREL's behavior ever changes. Counts from this route reflect
   the real ceiling of what's currently retrievable, not the group's true
   full historical output, which may be higher than what xREL's search will
   currently hand back through this endpoint. */
export const handleXrelGroup: Handler = async ({ request, env }) => {
  const url = new URL(request.url);
  const name = url.searchParams.get("name");
  if (!name) return json({ error: "pass ?name=<group>" }, 60, 400);
  const target = name.toLowerCase();

  // Known group: read its newest releases by id, no rate-limited search.
  // Falls through to the search if that comes back empty.
  const knownId = starredGroupId(name);
  if (knownId) {
    const res = await handleXrelP2PGroup({ request: new Request(`https://internal.invalid/api/xrel/p2p-group?max_pages=1&group_id=${knownId}`), env });
    const { list } = (await res.json()) as { list?: RawXrelRelease[] };
    if (list?.length) return json({ list }, 300, 200, 300);
  }

  // Confirmed live: xREL's search intermittently returns a non-OK response
  // under load -- this route gets hit far more often now that the catalog
  // proactively seeds starred groups on every page load, not just when
  // someone opens a group profile. fetchWithRetry (shared/fetchRetry.ts,
  // same retry discipline callGroq established) now covers the "retry a
  // non-ok response" case below -- this used to be a bespoke single retry
  // after a fixed 400ms pause, hand-rolled before that shared helper
  // existed; consolidated onto the same pattern every other external call
  // site in this app now uses, not a second divergent implementation.
  function apiUrl(page: number, bustCache: boolean): string {
    return (
      "https://api.xrel.to/v2/search/releases.json?q=" +
      enc(name) +
      "&scene=1&p2p=1&per_page=100&page=" +
      page +
      // Cloudflare's own edge cache (cacheTtlByStatus below still caches a
      // 2xx normally) would otherwise just replay a bad-but-200 response
      // for a same-URL retry too, since it's a "successful" status --
      // only used for the suspiciously-empty retry below, where a
      // genuinely fresh upstream attempt matters.
      (bustCache ? "&_r=" + Date.now() : "")
    );
  }

  // FIX (confirmed live, QA sweep): cacheEverything caches ANY status code
  // for the full cacheTtl, including a 429 -- this is likely exactly what
  // was observed during the crack-timing reconciliation work, where this
  // route kept returning 0 rows for every group (not just recently-empty
  // ones) for an extended stretch even though direct upstream calls
  // succeeded throughout. The busted-retry above only covers a 200-but-
  // empty body; a genuine non-200 status was still getting cached as-is
  // for 5 minutes per attempt. cacheTtlByStatus never caches an error
  // status, so a 429 self-heals on the very next request instead.
  const fetchOpts = { cf: { cacheTtlByStatus: { "200-299": 300, "300-599": 0 } } } as RequestInit;
  function fetchPage(page: number): Promise<Response> {
    return fetchWithRetry(apiUrl(page, false), fetchOpts);
  }

  function extractPageItems(data: SearchReleasesResponse): RawXrelRelease[] {
    return [...(data.results || []), ...(data.p2p_results || []).map(normalizeP2P)].filter(
      (rel) => (rel.group_name || "").toLowerCase() === target,
    );
  }

  const seen = new Map<string, RawXrelRelease>();
  let upstreamFailed = false;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await fetchPage(page);
    if (!r.ok) {
      // Page 1 failing must not be conflated with "this group genuinely has
      // 0 releases" -- see the cache-TTL note below.
      upstreamFailed = page === 1;
      break;
    }
    let pageItems = extractPageItems((await r.json()) as SearchReleasesResponse);

    // FIX (confirmed live, repeatedly): xREL can also return a plain 200 OK
    // on page 1 with a body that filters down to zero matching items -- not
    // a thrown/non-ok failure, so the check above never catches it. That's
    // implausible for a curated, actively-cracking STARRED_GROUPS entry
    // (confirmed live: caught DenuvOwO returning empty then real data
    // seconds apart on repeated identical requests -- this isn't rare).
    // A real second attempt, not just a shorter cache TTL -- the earlier
    // fix (see maxage below) only shortened how long a bad result gets
    // remembered for *future* callers; it didn't give *this* call, the one
    // steady-state sync itself is waiting on, any better odds of succeeding
    // in the first place. Cache-busted so this doesn't just replay
    // Cloudflare's own cached copy of the same empty response.
    if (!pageItems.length && page === 1) {
      await new Promise((res) => setTimeout(res, 500));
      const retry = await fetchWithRetry(apiUrl(1, true), fetchOpts);
      if (retry.ok) pageItems = extractPageItems((await retry.json()) as SearchReleasesResponse);
    }

    if (!pageItems.length) {
      upstreamFailed = page === 1;
      break;
    }

    let addedNew = false;
    for (const rel of pageItems) {
      if (!seen.has(rel.id)) {
        seen.set(rel.id, rel);
        addedNew = true;
      }
    }
    if (!addedNew) break;
  }

  // FIX (confirmed live): this used to cache every response for 900s
  // regardless of outcome, including a transient upstream failure that
  // produces an empty list -- one xREL rate-limit hit would then get
  // remembered as "this group has 0 releases" for the next 15 minutes,
  // for every caller (both the group profile page and the catalog's
  // background seed-merge), long after xREL itself had recovered. Both a
  // hard upstream failure AND a 200-but-zero-matching-items page 1 (see the
  // upstreamFailed assignment above) now get a 20s TTL so the next request
  // retries for real instead of replaying the same empty result -- neither
  // is trustworthy enough to cache as "this starred group really has 0
  // releases" for a curated, actively-cracking group. An empty result
  // reached via later pages simply running out of new content (addedNew
  // false) is real data and still caches normally.
  // Success TTL matches the shortened upstream cacheTtl above (300s) so the
  // response callers receive is never staler than the fetch that built it.
  const maxage = upstreamFailed ? 20 : 300;
  // Edge-cached on success: every open tab polls every starred group, and xREL rate-limits.
  return json({ list: [...seen.values()] }, maxage, 200, upstreamFailed ? 0 : maxage);
};
