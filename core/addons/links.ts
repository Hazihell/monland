import { backoff } from "../../lib/wait.ts";
import type { MonId, SubmonId } from "../../lib/ids.ts";
import type { AddonId, Link, LinkedRun, Start } from "../../protocol/addon.ts";
import { Programs, type Program } from "./process.ts";

// the longest a start waits for its addons, all of them together
const ASK_MS = 5e3;
const AGAIN_MS = 30e3;
const AGAIN_MOST = 60e3;

type Given = Start["given"];

// owed: the submon started before the addon said what it is for
type Kept = ({ $: "link" } & Link) | { $: "owed"; addon: AddonId; given?: Given };

type Owed = { mon: MonId; by: SubmonId | null; submon: SubmonId; name: string; given?: Given };

export type Linking = { links: Kept[]; texts: Array<{ addon: AddonId; text: string }> };

type Starting = Pick<Start, "submon" | "name"> & { given: Record<string, unknown> };

export type Records = {
  owed  : (addon: AddonId) => Owed[];
  taken : (submon: SubmonId, addon: AddonId, link: Link | null) => void;
  runs  : (addon: AddonId, of: { since: number } | { submon: SubmonId }) => LinkedRun[];
};

const HANDING = new WeakSet<Program>();

export namespace Links {

  export async function ask(all: Program[], { mon, by, script }: { mon: MonId; by: SubmonId | null; script: boolean }, tasks: Starting[], stop: AbortSignal): Promise<{ no: string } | Linking[]> {
    const asks = all.flatMap((p) => {
      const { program } = p.addon;
      const [field, input] = typeof program === "string" ? [] : [program.manifest.starts, program.starts];
      const starts = tasks.map(({ submon, name, given }): Start => ({ submon, name, given: input?.safeParse(given[p.addon.id]).data, again: false })).filter((s) => s.given !== undefined || (field?.required === true && !script));
      return field === undefined || starts.length === 0 ? [] : [{ p, starts }];
    });
    const till = Date.now() + ASK_MS;
    const refused = new AbortController();
    let no: string | null = null;
    const got = await Promise.all(asks.map(async ({ p, starts }) => {
      const out = await Programs.link(p, { mon, by, starts }, till, AbortSignal.any([stop, refused.signal]));
      if (out !== null && "no" in out) {
        no ??= out.no;
        refused.abort();
      }
      return { p, starts, links: out !== null && "links" in out ? out.links : null };
    }));
    if (no !== null) {
      return { no };
    }
    got.filter(({ links }) => links === null).forEach(({ p, starts }) => Programs.noted(p, "It didn't take the start of " + starts.map((s) => s.name).join(", ") + ": it started all the same, and is handed over later"));
    return tasks.map(({ submon }) => {
      const its = got.flatMap(({ p: { addon: { id } }, starts, links }) => {
        const at = starts.findIndex((s) => s.submon === submon);
        return at < 0 ? [] : [{ addon: id, given: starts[at].given, link: links?.[at] }];
      });
      return {
        links : its.map(({ addon, given, link }): Kept => (link === undefined ? { $: "owed", addon, given } : { $: "link", addon, key: link.key, label: link.label })),
        texts : its.flatMap(({ addon, link }) => (link?.text === undefined ? [] : [{ addon, text: link.text }])),
      };
    });
  }

  // each start it owes an answer about, till it has given them all or is down
  export async function hand_over(p: Program, records: Records, text: (of: Owed, text: string) => void): Promise<void> {
    if (HANDING.has(p)) {
      return;
    }
    HANDING.add(p);
    try {
      await handing(p, records, text);
    } finally {
      HANDING.delete(p);
    }
  }

}

async function handing(p: Program, records: Records, text: (of: Owed, text: string) => void): Promise<void> {
  const { id } = p.addon;
  for (let tries = 0; p.phase.$ === "up"; tries++) {
    const all = records.owed(id);
    if (all.length === 0) {
      return;
    }
    let taken = 0;
    for (const of of all) {
      const { mon, by, submon, name, given } = of;
      const out = await Programs.link(p, { mon, by, starts: [{ submon, name, given, again: true }] }, Date.now() + AGAIN_MS, p.life.signal);
      if (out === null) {
        continue;
      }
      taken += 1;
      if ("no" in out) {
        Programs.noted(p, "It refused " + name + ", which runs already, so that has no link: " + out.no);
        records.taken(submon, id, null);
        continue;
      }
      const [{ key, label, text: its }] = out.links;
      records.taken(submon, id, { addon: id, key, label });
      its !== undefined && text(of, its);
      records.runs(id, { submon }).forEach((run) => Programs.tell(p, { $: "run", ...run }));
    }
    if (taken < all.length) {
      await Bun.sleep(backoff(tries, AGAIN_MOST));
    }
  }
}
