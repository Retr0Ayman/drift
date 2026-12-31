import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import GameGrid from "./GameGrid";
import FilterBar from "./FilterBar";
import Pagination from "../ui/Pagination";
import { useCatalog } from "../../hooks/useCatalog";
import { usePageSize } from "../../hooks/usePageSize";
import { HOME_SEO_TITLE } from "../../lib/gameSeo";
import { usePageMeta } from "../../hooks/usePageMeta";
import { availableGenres, availableYears, passesFilters, sortGames, type SortKey, type StatusFilter } from "../../lib/filters";
import { gTimestamp } from "../../lib/catalog";
import { hasDenuvoNow, countDenuvoRemovals } from "../../lib/denuvoRemoval";

const VALID_STATUS: StatusFilter[] = ["all", "outdated", "hv", "trad", "uncracked", "unreleased"];

export default function Home() {
  const { games, hasMore, loading, loadMore } = useCatalog();
  usePageMeta({
    title: HOME_SEO_TITLE,
    description: `Live crack and build status for ${games.length || "dozens of"} PC games — hypervisor and traditional cracks side by side.`,
  });
  const [pageSize, setPageSize] = usePageSize(24);
  const [page, setPage] = useState(1);
  const [pendingPage, setPendingPage] = useState<number | null>(null);

  // Seeded once from ?status=&year=, set by the search bar's deterministic
  // "hypervisor games from june 2026" -> real-filter mapping (see
  // lib/searchIntent.ts) -- read only on first mount, same as any other
  // initial-state default, not kept in sync with the URL afterward.
  const [searchParams] = useSearchParams();
  const initialStatus = searchParams.get("status");
  const initialYear = searchParams.get("year");

  const [status, setStatus] = useState<StatusFilter>(
    initialStatus && (VALID_STATUS as string[]).includes(initialStatus) ? (initialStatus as StatusFilter) : "all",
  );
  const [genre, setGenre] = useState("all");
  const [year, setYear] = useState(initialYear || "all");
  const [sort, setSort] = useState<SortKey>("date-desc");

  const genres = useMemo(() => availableGenres(games), [games]);
  const years = useMemo(() => availableYears(games), [games]);

  // A genre/year that no longer appears in the live-growing catalog (e.g.
  // the archive walker hasn't reached it yet) falls back to "all" instead
  // of silently filtering to zero results forever.
  useEffect(() => {
    if (genre !== "all" && !genres.includes(genre)) setGenre("all");
  }, [genre, genres]);
  useEffect(() => {
    if (year !== "all" && !years.some((y) => String(y) === year)) setYear("all");
  }, [year, years]);

  const filtered = useMemo(
    () => sortGames(games.filter((g) => passesFilters(g, { status, genre, year })), sort),
    [games, status, genre, year, sort],
  );

  /* The masthead's one quiet line of real context, replacing the old hero's
     "Live signal" card of stat tiles. Same honesty rule as everywhere else:
     both figures are counted from the loaded catalog, never estimated, and
     each is simply omitted while there's nothing real to show yet rather
     than rendering a zero or a placeholder. */
  const catalogueMeta = useMemo(() => {
    if (!games.length) return null;
    const lastTs = games.reduce((mx, g) => Math.max(mx, gTimestamp(g)), 0);
    const parts = [`${games.length.toLocaleString()} titles tracked`];
    if (lastTs) {
      parts.push(`latest crack ${new Date(lastTs).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`);
    }
    return parts.join(" · ");
  }, [games]);

  // Same counts the tracker page headlines, from the same loaded catalogue.
  const denuvoLine = useMemo(() => {
    const on = games.filter(hasDenuvoNow).length;
    const removals = countDenuvoRemovals(games);
    return on || removals ? { on, removals } : null;
  }, [games]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const clampedPage = Math.min(page, totalPages);
  const pageItems = filtered.slice((clampedPage - 1) * pageSize, clampedPage * pageSize);

  useEffect(() => {
    setPage(1);
  }, [pageSize, status, genre, year, sort]);

  // Real pagination over the live-growing catalog: jumping to a page beyond
  // what's currently loaded fetches more xREL pages first, then lands on
  // it -- not an infinite-scroll sentinel, just pagination that's willing to
  // fetch ahead of itself when asked to. Only chases more data for the
  // default unfiltered/date-sorted view -- a filtered view can't assume the
  // next live page will contain matches, so it just paginates over what's
  // already loaded.
  const canChaseMore = status === "all" && genre === "all" && year === "all" && sort === "date-desc";
  useEffect(() => {
    if (pendingPage == null) return;
    if (!canChaseMore || filtered.length >= pendingPage * pageSize || !hasMore) {
      setPage(Math.min(pendingPage, Math.max(1, Math.ceil(filtered.length / pageSize))));
      setPendingPage(null);
    } else if (!loading) {
      loadMore();
    }
  }, [pendingPage, filtered.length, hasMore, loading, pageSize, loadMore, canChaseMore]);

  function goToPage(n: number) {
    if (n <= clampedPage || filtered.length >= n * pageSize || !hasMore || !canChaseMore) {
      setPage(n);
    } else {
      setPendingPage(n);
    }
  }

  return (
    <>
      {denuvoLine ? (
        <div className="wrap">
          <Link to="/denuvo-tracker" className="home-denuvo-strip">
            <span className="home-denuvo-strip-label">Denuvo tracker</span>
            <span className="home-denuvo-strip-stat">
              <b>{denuvoLine.on}</b> games still on Denuvo · <b>{denuvoLine.removals}</b> removals tracked
            </span>
            <span className="home-denuvo-strip-go" aria-hidden="true">
              →
            </span>
          </Link>
        </div>
      ) : null}
      <GameGrid
        games={pageItems}
        initialLoading={loading && games.length === 0}
        meta={catalogueMeta}
        filters={
          <FilterBar
            status={status}
            onStatusChange={setStatus}
            genre={genre}
            onGenreChange={setGenre}
            genres={genres}
            year={year}
            onYearChange={setYear}
            years={years}
            sort={sort}
            onSortChange={setSort}
          />
        }
      />
      <div className="wrap">
        <Pagination
          page={clampedPage}
          totalPages={totalPages}
          onChange={goToPage}
          pageSize={pageSize}
          onPageSizeChange={setPageSize}
          count={filtered.length}
        />
        {pendingPage != null ? <p className="catalogue-loading">Loading more titles…</p> : null}
      </div>
    </>
  );
}
