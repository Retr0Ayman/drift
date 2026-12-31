import type { Handler } from "../shared/types";
import { BASE_URL } from "./gamePage";

const STATIC_ROUTES = ["/", "/denuvo-tracker", "/groups", "/publishers", "/trending", "/digest"];
const EDGE_TTL_SITEMAP = 86400; // scans both tables (~20k rows read), so once a day

const slugify = (s: string): string =>
  (s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 60);

const escapeXml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/* Every game, group and publisher in D1. This used to list only what was on
   page 1 of the live browse feed (~100 releases), leaving most of the catalog
   unlisted. A sitemap may hold 50,000 URLs, far above this catalog's size. */
export const handleSitemap: Handler = async ({ env }) => {
  const db = env.orlaz_catalog;
  try {
    const [games, groups, publishers] = await Promise.all([
      db.prepare("SELECT id, last_release_ts FROM games").all<{ id: string; last_release_ts: number | null }>(),
      db.prepare("SELECT DISTINCT group_name AS name FROM releases WHERE is_anonymous = 0").all<{ name: string }>(),
      db.prepare("SELECT DISTINCT publisher AS name FROM games WHERE publisher > ''").all<{ name: string }>(),
    ]);
    const urls = new Map<string, string>(STATIC_ROUTES.map((u) => [u, ""]));
    for (const g of games.results || [])
      urls.set(`/game/${encodeURIComponent(g.id)}`, g.last_release_ts ? new Date(g.last_release_ts * 1000).toISOString().slice(0, 10) : "");
    for (const [kind, rows] of [["group", groups.results], ["publisher", publishers.results]] as const)
      for (const r of rows || []) if (slugify(r.name)) urls.set(`/${kind}/${slugify(r.name)}`, "");

    const body =
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      [...urls].map(([u, mod]) => `  <url><loc>${escapeXml(BASE_URL + u)}</loc>${mod ? `<lastmod>${mod}</lastmod>` : ""}</url>`).join("\n") +
      `\n</urlset>\n`;
    return new Response(body, {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        "Cloudflare-CDN-Cache-Control": `public, max-age=${EDGE_TTL_SITEMAP}`,
      },
    });
  } catch {
    // An empty sitemap would tell crawlers the pages are gone; a 503 means retry.
    return new Response("Sitemap temporarily unavailable", { status: 503, headers: { "Retry-After": "3600" } });
  }
};
