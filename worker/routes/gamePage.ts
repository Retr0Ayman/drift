import type { Handler } from "../shared/types";
import type { Env } from "../shared/env";
import { EDGE_TTL } from "../shared/http";
import { methodForGroup } from "../shared/constants";
import { DENUVO_SEO, SITE_NAME, gameSeoDescription, gameSeoTitle } from "../../src/lib/gameSeo";

export const BASE_URL = "https://drift.orlaz.workers.dev";

interface Meta {
  title: string;
  description: string;
  path: string;
  image?: string | null;
}

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/* The SPA shell is one static file, so every URL used to answer with the same
   <title> and no description: link previews (Discord, Reddit) and crawlers
   that don't run JS saw identical pages. Fills the shell in per URL. */
async function shell(env: Env, meta: Meta | null, status: number, edgeTtl: number): Promise<Response> {
  // A fresh request, so a visitor's If-None-Match can't turn this into a 304.
  const base = await env.ASSETS.fetch(new Request(`${BASE_URL}/`));
  const headers = new Headers(base.headers);
  headers.delete("ETag"); // it describes the unmodified shell
  headers.set("Cloudflare-CDN-Cache-Control", edgeTtl > 0 ? `public, max-age=${edgeTtl}` : "no-store");
  if (status === 404) headers.set("X-Robots-Tag", "noindex");
  const res = new Response(base.body, { status, headers });
  if (!meta) return res;

  const title = `${meta.title} · ${SITE_NAME}`;
  const url = BASE_URL + meta.path;
  const head =
    `<link rel="canonical" href="${esc(url)}"><meta property="og:url" content="${esc(url)}">` +
    (meta.image ? `<meta property="og:image" content="${esc(meta.image)}"><meta name="twitter:card" content="summary_large_image">` : "");
  const noscript = `<noscript><h1>${esc(meta.title)}</h1><p>${esc(meta.description)}</p></noscript>`;
  const set = (value: string) => ({ element: (e: Element) => void e.setAttribute("content", value) });
  return new HTMLRewriter()
    .on("title", { element: (e) => void e.setInnerContent(title) })
    .on('meta[name="description"]', set(meta.description))
    .on('meta[property="og:title"]', set(title))
    .on('meta[property="og:description"]', set(meta.description))
    .on("head", { element: (e) => void e.append(head, { html: true }) })
    .on("body", { element: (e) => void e.append(noscript, { html: true }) })
    .transform(res);
}

interface Row {
  title: string;
  tags: string | null;
  former_tags: string | null;
  header: string | null;
  group_name: string | null;
  date: string | null;
  ts: number | null;
  is_repack: number | null;
  is_anonymous: number | null;
}

const list = (s: string | null): string[] => {
  try {
    const v: unknown = JSON.parse(s || "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export const handleGamePage: Handler = async ({ request, env }) => {
  let id = "";
  try {
    id = decodeURIComponent(new URL(request.url).pathname.split("/")[2] || "");
  } catch {
    return shell(env, null, 404, 0);
  }
  let rows: Row[];
  try {
    const r = await env.orlaz_catalog
      .prepare(
        `SELECT g.title, g.tags, g.former_tags, g.header, r.group_name, r.date, r.ts, r.is_repack, r.is_anonymous
         FROM games g LEFT JOIN releases r ON r.game_id = g.id WHERE g.id = ?`,
      )
      .bind(id)
      .all<Row>();
    rows = r.results || [];
  } catch {
    return shell(env, null, 200, 0); // D1 unavailable: the plain app, never a false 404
  }
  if (!rows.length) return shell(env, null, 404, 0);
  const g = rows[0];
  const game = {
    title: g.title,
    tags: list(g.tags),
    formerTags: list(g.former_tags),
    releases: rows
      .filter((r) => r.group_name)
      .map((r) => ({ group: r.group_name as string, date: r.date, ts: r.ts, method: methodForGroup(r.group_name as string), isRepack: !!r.is_repack, isAnonymous: !!r.is_anonymous })),
  };
  return shell(env, { title: gameSeoTitle(g.title), description: gameSeoDescription(game), path: `/game/${encodeURIComponent(id)}`, image: g.header }, 200, EDGE_TTL);
};

export const handleDenuvoPage: Handler = ({ env }) => shell(env, { ...DENUVO_SEO, path: "/denuvo-tracker" }, 200, EDGE_TTL);
