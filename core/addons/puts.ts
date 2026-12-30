import { z } from "zod";
import { Disk } from "../disk/disk.ts";
import type { MonId, SubmonId } from "../../lib/ids.ts";
import type { AddonId, FromAddon, Wait, Working } from "../../protocol/addon.ts";

type Said = Pick<Extract<FromAddon, { $: "put" }>, "mon" | "submon" | "state" | "waits" | "works" | "text">;

type Kept = { state: unknown; waits: Array<Wait & { since: number }>; works?: Working[]; text: string };

export type Whose = MonId | SubmonId;

const ROW = z.object({ addon: z.string().brand<"AddonId">(), whose: z.string().brand<"MonId">(), kept: Disk.json(z.object({ state: z.unknown(), waits: z.array(z.custom<Kept["waits"][number]>()), works: z.array(z.custom<Working>()).optional(), text: z.string() })) });

let ALL: Map<Whose, Map<AddonId, Kept>> | null = null;

export namespace Puts {

  export function of(whose: Whose): Array<[AddonId, Kept]> {
    return [...all().get(whose) ?? []];
  }

  export function whose(addon: AddonId): Whose[] {
    return [...all()].flatMap(([whose, kept]) => (kept.has(addon) ? [whose] : []));
  }

  export function put(addon: AddonId, { mon, submon, state, waits, works, text }: Said): void {
    const whose = submon ?? mon;
    const was = all().get(whose)?.get(addon) ?? { state: null, waits: [], works: [], text: "" };
    const since = new Map(was.waits.map((w) => [w.key, w.since]));
    const now: Kept = { state: state ?? (state === null ? null : was.state), waits: waits?.map((w) => ({ ...w, since: w.since ?? since.get(w.key) ?? Date.now() })) ?? was.waits, works: works ?? was.works, text: text ?? was.text };
    if (now.state === null && now.waits.length === 0 && (now.works ?? []).length === 0 && now.text === "") {
      all().get(whose)?.delete(addon);
      Disk.open().query("delete from puts where addon = ? and whose = ?").run(addon, whose);
      return;
    }
    all().set(whose, by_addon([...all().get(whose) ?? [], [addon, now]]));
    Disk.open().query("insert or replace into puts (addon, whose, kept) values (?, ?, ?)").run(addon, whose, JSON.stringify(now));
  }

  export function drop(whose: Whose): void {
    all().delete(whose);
    Disk.open().query("delete from puts where whose = ?").run(whose);
  }

  export function clear(addon: AddonId): void {
    all().forEach((kept) => kept.delete(addon));
    Disk.open().query("delete from puts where addon = ?").run(addon);
  }

}

function by_addon(kept: Array<[AddonId, Kept]>): Map<AddonId, Kept> {
  return new Map(kept.sort(([a], [b]) => (a < b ? -1 : 1)));
}

function all(): Map<Whose, Map<AddonId, Kept>> {
  if (ALL === null) {
    ALL = new Map();
    Disk.open().run("create table if not exists puts (addon text not null, whose text not null, kept text not null, primary key (addon, whose))");
    for (const { addon, whose, kept } of Disk.readable(Disk.open().query("select * from puts order by addon").all(), (x) => Disk.row("puts", ROW, x))) {
      ALL.set(whose, (ALL.get(whose) ?? new Map<AddonId, Kept>()).set(addon, kept));
    }
  }
  return ALL;
}
