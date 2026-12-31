import { useEffect, useMemo, useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import type { Game } from "../../types/game";
import { useCatalog } from "../../hooks/useCatalog";
import AmbientWash from "./AmbientWash";
import Carousel from "./Carousel";
import ReleaseCard from "./ReleaseCard";
import DlcRow from "./DlcRow";
import FaqSection from "./FaqSection";
import GameFact from "./GameFact";
import CrackOutlook from "./CrackOutlook";
import CrackEtaPredictor from "./CrackEtaPredictor";
import CrackTimeline from "./CrackTimeline";
import DenuvoRemovalNote from "./DenuvoRemovalNote";
import GlassPanel from "../ui/GlassPanel";
import Pill from "../ui/Pill";
import DrmTag from "../ui/DrmTag";
import Reveal from "../ui/Reveal";
import WatchToggle from "../ui/WatchToggle";
import NotifyToggle from "../ui/NotifyToggle";
import Tabs, { type TabDef } from "../ui/Tabs";
import SegmentedControl from "../ui/SegmentedControl";
import { gameSeoDescription, gameSeoTitle } from "../../lib/gameSeo";
import { usePageMeta } from "../../hooks/usePageMeta";
import { usePageStructuredData } from "../../hooks/usePageStructuredData";
import { usePlatformP2PIndex } from "../../hooks/usePlatformP2PIndex";
import { useGameScreenshots } from "../../hooks/useGameScreenshots";
import { useAmbientAccent } from "../../hooks/useAmbientAccent";
import { mergeP2PReleases } from "../../lib/catalog";
import {
  bestBuild,
  coverImg,
  driftDelta,
  fmtBuild,
  gStatus,
  recencyStatusFor,
  sortReleasesByPriority,
  statusMeta,
  steamLink,
  steamdbLink,
  survivalHrs,
} from "../../lib/format";
import "./GameDetail.css";

const STATUS_RING: Record<string, { bg: string; label: string }> = {
  hv: { bg: "var(--hv)", label: "HVB" },
  dead: { bg: "var(--dead)", label: "CRK" },
  unc: { bg: "var(--unc)", label: "UNC" },
  unr: { bg: "var(--unv)", label: "N/A" },
};

/* An appid resolving doesn't guarantee every image size actually exists on
   Steam's CDN -- confirmed live on Watch Dogs, missing one of the three
   sizes this carousel requests. The old onError just hid the broken <img>
   in place, leaving an empty box where a slide should be. Falls back to
   the exact same placeholder treatment an unresolved game's slides already
   get, per-slide, instead of rendering nothing. */
function CarouselSlideImage({ src, index }: { src: string; index: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className="carousel-placeholder">
        Screenshot {index + 1}
        <br />
        <span>streams from Steam when live</span>
      </div>
    );
  }
  // Same eager-first/lazy-rest pattern GameCard.tsx already uses -- only the
  // first slide is visible on mount, the rest shouldn't compete with it (or
  // the rest of the page) for bandwidth until the user actually scrolls the
  // carousel to them.
  return <img src={src} alt="" loading={index === 0 ? "eager" : "lazy"} onError={() => setFailed(true)} />;
}

export default function GameDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { games, mergeOne } = useCatalog();
  const game = games.find((g) => g.id === id);
  const { index: p2pIndex } = usePlatformP2PIndex();

  // P2P groups (voices38/DenuvOwO) never appear in the browse feed
  // game.releases is built from -- merge in whatever they have for this
  // exact title before anything downstream reads game.releases, so a
  // P2P-only crack isn't silently invisible on its own game page. Memoized
  // so this only produces a new object when the inputs actually change --
  // mergeP2PReleases returns a fresh array whenever it has something to
  // merge, and an unmemoized `{...game, releases: merged}` on every render
  // would make FaqSection's `[game]`-dependent effect re-fire constantly.
  const mergedGame: Game | undefined = useMemo(() => {
    if (!game) return undefined;
    const merged = mergeP2PReleases(game.releases, game.title, p2pIndex);
    return merged === game.releases ? game : { ...game, releases: merged };
  }, [game, p2pIndex]);

  // PERF: worker/routes/catalog.ts's bulk sync deliberately omits desc (an
  // avg ~690 chars * ~2000 games nothing on any grid/list page ever reads)
  // -- undefined here means "not fetched yet" (never "genuinely blank",
  // which the bulk payload still represents as ""), so this fetches it
  // exactly once, only for the one game actually being viewed, and patches
  // it onto the shared catalog via mergeOne so revisiting this game later
  // in the same session doesn't refetch it.
  useEffect(() => {
    if (!game || game.desc !== undefined) return;
    let cancelled = false;
    fetch(`/api/catalog/game?id=${encodeURIComponent(game.id)}`)
      .then((r) => r.json())
      .then((data: { desc?: string }) => {
        if (!cancelled) mergeOne({ id: game.id, desc: data.desc ?? "" });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [game, mergeOne]);

  const screenshots = useGameScreenshots(game?.appid);
  useAmbientAccent(mergedGame?.accentColorPrimary, mergedGame?.accentColorSecondary);
  // Cracks are the default/primary view everywhere a release list renders
  // (orlaz-crack-priority-repack-toggle.md) -- a repack rebundled someone
  // else's DRM bypass, it didn't perform one, so it must never sit on
  // equal visual footing with a genuine crack just because it's tagged
  // differently. "genuine" mirrors lib/format.ts's earliestGenuineRelease
  // exactly (!isRepack && !isAnonymous), the same bar already used to
  // decide what counts as a real "first crack" on the Crack Timeline.
  // Declared here, before the !mergedGame early return below, not next to
  // where it's used further down -- every hook in this component must run
  // unconditionally on every render (Rules of Hooks), and this component
  // has an early return for the "title not found" case.
  const [showRepacks, setShowRepacks] = useState(false);

  // Scroll-to-top on navigation is PageTransition's job now (it fires
  // reliably on every real navigation via location.key, and goes through
  // Lenis's own API when the global smooth-scroll instance is active --
  // see that file's own comment). A second, separate window.scrollTo here
  // raced against Lenis's re-asserted position on its own animation frame
  // instead of reinforcing it.
  usePageMeta({
    title: mergedGame ? gameSeoTitle(mergedGame.title) : "Title not found",
    description: mergedGame ? gameSeoDescription(mergedGame) : undefined,
    image: game ? coverImg(game) || undefined : undefined,
  });

  // Real, sourced facts only -- datePublished only when mergedGame.released
  // actually parses (Steam's own string, same Date.parse() lib/format.ts's
  // survivalHrs already relies on), and a Metacritic-sourced Review rather
  // than a fabricated aggregateRating: schema.org expects a real reviewCount
  // alongside any aggregateRating, which this app doesn't have, so citing
  // one real critic score with its real source is the honest structured-data
  // equivalent instead of inventing a count to satisfy the schema.
  const releaseMs = mergedGame?.released ? Date.parse(mergedGame.released) : NaN;
  usePageStructuredData(
    mergedGame
      ? {
          "@context": "https://schema.org",
          "@type": "VideoGame",
          name: mergedGame.title,
          url: `https://drift.orlaz.workers.dev/game/${mergedGame.id}`,
          description: mergedGame.desc || undefined,
          image: coverImg(mergedGame) || undefined,
          genre: mergedGame.genres?.length ? mergedGame.genres : undefined,
          publisher: mergedGame.publisher ? { "@type": "Organization", name: mergedGame.publisher } : undefined,
          author: mergedGame.developer ? { "@type": "Organization", name: mergedGame.developer } : undefined,
          datePublished: !isNaN(releaseMs) ? new Date(releaseMs).toISOString().slice(0, 10) : undefined,
          review: mergedGame.metacritic
            ? {
                "@type": "Review",
                author: { "@type": "Organization", name: "Metacritic" },
                reviewRating: { "@type": "Rating", ratingValue: mergedGame.metacritic, bestRating: 100, worstRating: 0 },
              }
            : undefined,
        }
      : null,
  );

  if (!mergedGame) {
    return (
      <div className="wrap detail-notfound">
        <p>Title not found.</p>
        <Link to="/">‹ Back home</Link>
      </div>
    );
  }

  const sm = statusMeta(mergedGame);
  const ring = STATUS_RING[sm.cls];
  const bd = bestBuild(mergedGame);
  const drift = driftDelta(mergedGame);
  const survival = survivalHrs(mergedGame);

  // Images only -- no trailer slide (the YouTube-search trailer link was
  // flaky enough in practice not to be worth keeping).
  //
  // FIX (confirmed live, Watch Dogs 2): cover-first was NOT what this
  // carousel did before this fix -- a prior decision (commit 81c7284,
  // predates this session) deliberately led with real Steam screenshots
  // instead, reasoning that coverImg()'s D1-backed header field is always
  // a fixed 460x215 store-thumbnail size (confirmed: naturalWidth 460 in
  // the rendered carousel) that reads blurry when stretched to fill this
  // carousel, while a real screenshot (path_full, ~1920x1080) doesn't.
  // That tradeoff is real, but confirmed live this reads wrong regardless
  // -- a game's own cover/header art is what a visitor expects to see
  // first, sharpness of the FIRST frame specifically is worth less than
  // that expectation. coverImg() now always leads; screenshots (still up
  // to 2) follow it, not the other way around. useGameScreenshots still
  // fetches live, still up to 2 real screenshots -- only the order
  // changed. coverImg() itself remains untouched -- card grids, list
  // rows, and the social meta image (usePageMeta below) still want the
  // small thumbnail, not this carousel-specific ordering.
  const carouselSources = [coverImg(mergedGame), ...screenshots.slice(0, 2)].filter(
    (src, i, arr): src is string => !!src && arr.indexOf(src) === i,
  );
  const slides = mergedGame.appid
    ? carouselSources.map((src, i) => <CarouselSlideImage key={src} src={src} index={i} />)
    : [0, 1, 2].map((i) => (
        <div className="carousel-placeholder" key={i}>
          Screenshot {i + 1}
          <br />
          <span>streams from Steam when live</span>
        </div>
      ));

  const releases = sortReleasesByPriority(mergedGame.releases);
  const genuineReleases = releases.filter((r) => !r.isRepack && !r.isAnonymous);
  const repackReleases = releases.filter((r) => r.isRepack || r.isAnonymous);
  const visibleReleases = showRepacks ? repackReleases : genuineReleases;

  const tabs: TabDef[] = [
    {
      value: "cracks",
      label: `Crack options${releases.length ? ` (${releases.length})` : ""}`,
      content: (
        <div className="detail-releases">
          <CrackOutlook game={mergedGame} />
          <CrackTimeline game={mergedGame} />
          <CrackEtaPredictor game={mergedGame} />
          {repackReleases.length ? (
            <SegmentedControl
              ariaLabel="Cracks or repacks"
              value={showRepacks ? "repacks" : "cracks"}
              onChange={(v) => setShowRepacks(v === "repacks")}
              options={[
                { value: "cracks", label: `Cracks (${genuineReleases.length})` },
                { value: "repacks", label: `Repacks (${repackReleases.length})` },
              ]}
            />
          ) : null}
          <div className="detail-release-list">
            {visibleReleases.length ? (
              visibleReleases.map((r, i) => (
                <ReleaseCard key={i} game={mergedGame} release={r} recencyStatus={recencyStatusFor(r, releases)} />
              ))
            ) : (
              <GlassPanel className="detail-release-empty">
                {showRepacks
                  ? "No repacks tracked."
                  : gStatus(mergedGame) === "unreleased"
                    ? "Unreleased — no crack tracked yet."
                    : "No crack tracked yet."}
              </GlassPanel>
            )}
          </div>
          {releases.length ? (
            <div className="detail-legend">
              <span>
                <i className="legend-dot legend-dot--cur" />
                Current — crack build matches or beats the latest Steam build
              </span>
              <span>
                <i className="legend-dot legend-dot--out" />
                Outdated — crack build trails the latest Steam build
              </span>
              <span>
                <i className="legend-dot legend-dot--unv" />
                Unverified — live-tracked release with no confirmed build number yet
              </span>
            </div>
          ) : null}
        </div>
      ),
    },
    {
      value: "overview",
      label: "Overview",
      content: (
        <div className="detail-overview">
          <div className="detail-about">
            <p>{mergedGame.desc === undefined ? "Loading description…" : mergedGame.desc || "No description available."}</p>
          </div>
        </div>
      ),
    },
    ...(mergedGame.dlc && mergedGame.dlc.length
      ? [
          {
            value: "dlc",
            label: `Editions & DLC (${mergedGame.dlc.length})`,
            content: (
              <GlassPanel className="detail-dlc-list">
                {mergedGame.dlc.map((d, i) =>
                  d.appid ? (
                    <DlcRow key={i} appid={d.appid} fallbackName={d.n} />
                  ) : (
                    <div className="detail-dlc-row" key={i}>
                      <span>{d.n}</span>
                      <span className="detail-dlc-price">{d.p}</span>
                    </div>
                  ),
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),
    {
      value: "faq",
      label: "FAQ",
      content: <FaqSection game={mergedGame} />,
    },
  ];

  return (
    <div className="wrap detail">
      <AmbientWash gameId={mergedGame.id} primary={mergedGame.accentColorPrimary} secondary={mergedGame.accentColorSecondary} />
      <button className="back-link" onClick={() => navigate(-1)}>
        ‹ All titles
      </button>
      <div className="detail-grid">
        <div className="detail-main">
          <Carousel slides={slides} />

          <Reveal>
            <div className="detail-head">
              <div className="detail-code">{(mergedGame.genres || []).join(" · ")}</div>
              <div className="detail-title-row">
                <h1>{mergedGame.title}</h1>
                <WatchToggle gameId={mergedGame.id} size="lg" />
              </div>
              <NotifyToggle gameId={mergedGame.id} className="detail-notify" />
              <div className="detail-metarow">
                <div className="detail-meta">
                  <span className="k">Developer</span>
                  <span className="v">{mergedGame.developer || "—"}</span>
                </div>
                <div className="detail-meta">
                  <span className="k">Publisher</span>
                  <span className="v">{mergedGame.publisher || "—"}</span>
                </div>
                <div className="detail-meta">
                  <span className="k">Released</span>
                  <span className="v">{mergedGame.released || "—"}</span>
                </div>
                <div className="detail-meta">
                  <span className="k">Protection</span>
                  {/* Same DrmTag treatment the tag row below already uses --
                      reused here, not reinvented, per the pill overhaul's
                      own "one visual family per meaning" rule. Real data
                      only (game.tags, populated by the PCGamingWiki lookup
                      in worker/backfill/pcgamingwiki.ts) -- "None confirmed"
                      when empty is an honest statement about what's known,
                      never a guessed DRM. */}
                  <span className="v detail-meta-protection">
                    {(mergedGame.tags || []).length
                      ? (mergedGame.tags || []).map((t) => <DrmTag key={t}>{t}</DrmTag>)
                      : "None confirmed"}
                    {/* BUG FIX (confirmed live, 007 First Light): current
                        tags alone made this game look like it only ever had
                        plain Steam DRM, directly contradicting its own Crack
                        Timeline (a hypervisor release -- a technique that
                        exists specifically to bypass Denuvo Anti-Tamper, not
                        plain Steam DRM). formerTags is real PCGamingWiki
                        Removed_DRM data (pcgamingwiki.ts's classifyDrm),
                        never inferred -- muted "unv" tone since this is
                        informational history, not a current-state claim. */}
                    {(mergedGame.formerTags || []).map((t) => (
                      <DrmTag key={"former-" + t} className="drm-tag--former" title={`Previously used, since removed -- ${t} no longer protects this game`}>
                        {t} (removed)
                      </DrmTag>
                    ))}
                  </span>
                  <DenuvoRemovalNote game={mergedGame} />
                </div>
              </div>
              {/* FIX (confirmed live, Watch Dogs 2): this used to also
                  re-render mergedGame.tags here via DrmTag, right below the
                  dedicated "Protection" meta-row above that already shows
                  the exact same DRM data -- a real duplicate, not a design
                  choice, visible live as a faded/ghosted second layer of
                  DRM tag text bleeding through behind the genre pills.
                  Genres only here now; DRM has exactly one home. */}
              <div className="detail-genres">
                {(mergedGame.genres || []).map((t) => (
                  <Pill key={t}>{t}</Pill>
                ))}
              </div>
              {mergedGame.metacritic || mergedGame.reviewPct ? (
                <div className="detail-stats">
                  {mergedGame.metacritic ? (
                    <div className="detail-stat">
                      <div className="detail-stat-badge">{mergedGame.metacritic}</div>
                      <div>
                        <div className="detail-stat-l">Metascore</div>
                        <div className="detail-stat-v">Critics</div>
                      </div>
                    </div>
                  ) : null}
                  {mergedGame.reviewPct ? (
                    <div className="detail-stat">
                      <div>
                        <div className="detail-stat-l">Steam reviews</div>
                        <div className="detail-stat-v">{mergedGame.reviewPct}% positive</div>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Reveal>

          <Reveal delay={0.08}>
            <Tabs tabs={tabs} defaultValue="cracks" ariaLabel={`${mergedGame.title} detail sections`} />
          </Reveal>
        </div>

        <aside className="detail-side">
          <GlassPanel className="side-panel" frost>
            <div className="status-big">
              <div className="status-ring" style={{ background: ring.bg }}>
                {ring.label}
              </div>
              <div>
                <div className="status-label">{sm.label}</div>
                <div className="status-sub">
                  {mergedGame.releases.length} crack option{mergedGame.releases.length === 1 ? "" : "s"} tracked
                </div>
              </div>
            </div>
            <div className="build-box">
              <div className="build-row">
                <span className="k">Latest Steam build</span>
                <span className="v">{fmtBuild(mergedGame.currentBuild)}</span>
              </div>
              <div className="build-row">
                <span className="k">Best crack build</span>
                {bd != null ? (
                  <span className="v" style={{ color: drift > 0 ? "var(--out)" : "var(--accent)" }}>
                    {fmtBuild(bd)}
                  </span>
                ) : releases.length ? (
                  // A bare "—" here read as a rendering failure, not a real
                  // state -- releases.length > 0 means we do have tracked
                  // cracks, they just don't carry a confirmed Steam build id
                  // (the common case for traditional scene dirnames). Same
                  // language ReleaseCard already uses for this exact state.
                  <span className="v" style={{ color: "var(--unv)" }}>
                    Unverified
                  </span>
                ) : (
                  <span className="v">—</span>
                )}
              </div>
              <div className="build-row">
                <span className="k">Survival</span>
                {survival != null ? (
                  <span className="v">{(survival < 0 ? "−" : "+") + Math.abs(survival) + "h"}</span>
                ) : bd == null && releases.length ? (
                  // FIX (confirmed live, Watch Dogs 2): survivalHrs correctly
                  // refuses to guess when there's no confirmed crack build to
                  // measure survival against (traditional-scene dirnames
                  // often carry no Steam build id at all, see
                  // parseBuildFromDirname's own comment) -- that's honest,
                  // not broken, but a bare "—" here read exactly like a
                  // rendering failure. Same "Unverified" language/styling
                  // the Best crack build row right above already uses for
                  // this identical underlying cause.
                  <span className="v" style={{ color: "var(--unv)" }}>
                    Unverified
                  </span>
                ) : (
                  <span className="v">—</span>
                )}
              </div>
            </div>
          </GlassPanel>

          <GlassPanel className="side-panel side-actions" frost>
            <a className="btn btn--accent" href={steamLink(mergedGame)} target="_blank" rel="noopener noreferrer">
              View on Steam
            </a>
            <a className="btn btn--glass" href={steamdbLink(mergedGame)} target="_blank" rel="noopener noreferrer">
              Build history · SteamDB
            </a>
            <a className="btn btn--outline" href={mergedGame.source.url} target="_blank" rel="noopener noreferrer">
              News source · {mergedGame.source.name}
            </a>
          </GlassPanel>

          <GameFact game={mergedGame} />
        </aside>
      </div>
    </div>
  );
}
