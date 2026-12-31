/* Frontend + API are the same Worker now (ASSETS binding + explicit /api/*
   routing in worker/index.ts), so CORS isn't load bearing in production --
   kept only so local dev (Vite on one port, `wrangler dev` on another) still
   works without extra config. */
export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

// How long Workers Cache (`cache.enabled` in wrangler.jsonc) may serve a D1-backed
// response without running the Worker. Cloudflare's edge only: browsers still
// follow the shorter Cache-Control max-age.
export const EDGE_TTL = 3600;
const EDGE_HEADER = "Cloudflare-CDN-Cache-Control";

/* Pass `edgeTtl` only on a public GET route's SUCCESS path. Error fallbacks are
   often a 200 with an empty list, and caching one would pin an empty catalog. */
export function json(obj: unknown, maxage: number, status = 200, edgeTtl = 0): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      ...CORS,
      "Content-Type": "application/json",
      "Cache-Control": `public, max-age=${maxage}`,
      ...(edgeTtl > 0 ? { [EDGE_HEADER]: `public, max-age=${edgeTtl}` } : {}),
    },
  });
}

/* Edge caching is opt-in: anything that didn't ask for it (watchlist sync,
   admin, push, error fallbacks) is marked no-store for the edge. */
export function edgeOptIn(r: Response): Response {
  if (r.headers.has(EDGE_HEADER)) return r;
  const out = new Response(r.body, r);
  out.headers.set(EDGE_HEADER, "no-store");
  return out;
}

export function relay(r: Response, maxage = 900): Response {
  return new Response(r.body, {
    status: r.status,
    headers: {
      ...CORS,
      "Content-Type": r.headers.get("Content-Type") || "application/json",
      "Cache-Control": `public, max-age=${maxage}`,
    },
  });
}

export const enc = (s: string | null | undefined): string => encodeURIComponent(s || "");
