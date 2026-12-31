import { describe, expect, it } from "vitest";
import { groupRowsByTitle } from "./parse";
import { pickFresh, SYNC_NEW_TITLE_CAP } from "../scheduled";
import type { RawXrelRelease } from "../shared/xrel";

const row = (title: string, dirname: string): RawXrelRelease =>
  ({ id: dirname, dirname, group_name: dirname.split("-").pop(), time: 1798574270, ext_info: { id: "x", type: "master_game", title } }) as RawXrelRelease;
const only = (title: string, dirname: string) => [...groupRowsByTitle([row(title, dirname)]).values()][0];

describe("xREL titles that don't name the release's real game", () => {
  it.each([
    ["South Park: Die rektakuläre Zerreißprobe", "South.Park.The.Fractured.But.Whole.PROPER-MDT", "south-park-the-fractured-but-whole"],
    ["Shin Megami Tensei V", "Shin.Megami.Tensei.V.Vengeance-Natsue", "shin-megami-tensei-v-vengeance"],
    ["Persona 4", "Persona.4.Golden.MULTi9-Natsue", "persona-4-golden"],
    ["Hatsune Miku", "Hatsune.Miku.Project.DIVA.Mega.Mix.Plus-Natsue", "hatsune-miku-project-diva-mega-mix"],
  ])("%s / %s", (title, dirname, id) => {
    expect(only(title, dirname).id).toBe(id);
  });

  it("leaves other releases alone", () => {
    expect(only("Hatsune Miku", "Hatsune.Miku.Logic.Paint.S-GRP").title).toBe("Hatsune Miku");
    expect(only("Watch Dogs 2", "Watch.Dogs.2.Crack.Fix-SAKURAA")).toMatchObject({ id: "watch-dogs-2", releases: [{ group_name: "SAKURAA", method: "trad" }] });
  });
});

describe("pickFresh", () => {
  it("reaches every title over successive ticks, even if none ever resolve", () => {
    const all = Array.from({ length: 10 }, (_, i) => i);
    const seen = new Set<number>();
    for (let tick = 0; tick < 10; tick++) {
      const got = pickFresh(all, tick * 900_000);
      expect(got).toHaveLength(SYNC_NEW_TITLE_CAP);
      got.forEach((x) => seen.add(x));
    }
    expect(seen.size).toBe(10);
  });
});
