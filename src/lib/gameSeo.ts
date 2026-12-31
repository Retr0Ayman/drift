/* One source for a page's search title/description, used by BOTH the Worker
   (worker/routes/gamePage.ts, for the first HTML response) and the client
   (GameDetail/DenuvoTracker). Google indexes the page after React has run, so
   if the two disagreed the client's version would silently win. */
export const SITE_NAME = "orlaz";

export interface SeoRelease {
  group: string;
  date?: string | null;
  ts?: number | null;
  method: "hv" | "trad";
  isRepack?: boolean;
  isAnonymous?: boolean;
}

export interface SeoGame {
  title: string;
  tags?: string[];
  formerTags?: string[];
  releases: SeoRelease[];
}

const hasDenuvo = (tags: string[] | undefined): boolean => !!tags?.some((t) => /denuvo anti-tamper/i.test(t));

export const gameSeoTitle = (title: string): string => `Is ${title} Cracked? Crack & Denuvo Status`;

/* Same status rule as format.ts's gStatus (any release = cracked, any hv
   release = hypervisor), but only a genuine release is ever credited. */
export function gameSeoDescription(g: SeoGame): string {
  const latest = g.releases.filter((r) => !r.isRepack && !r.isAnonymous).sort((a, b) => (b.ts || 0) - (a.ts || 0))[0];
  let status: string;
  if (!g.releases.length) status = `Not yet: no crack is recorded for ${g.title}.`;
  else if (g.releases.some((r) => r.method === "hv")) status = `Yes, ${g.title} has a hypervisor bypass.`;
  else status = `Yes, ${g.title} is cracked.`;
  const credit = latest ? ` Latest release: ${latest.group}${latest.date ? `, ${latest.date}` : ""}.` : "";
  const drm = hasDenuvo(g.tags) ? " Currently uses Denuvo." : hasDenuvo(g.formerTags) ? " Denuvo has been removed." : "";
  return `${status}${credit}${drm} Status tracking only, no downloads.`;
}

export const HOME_SEO_TITLE = "PC Game Crack Status & Denuvo Tracker";
export const DENUVO_SEO = {
  title: "Denuvo Removal Tracker: Games That Dropped Denuvo",
  description: "Which PC games have had Denuvo removed and when, which still use it, and how long each publisher usually takes to drop it.",
};
