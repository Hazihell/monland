import { useState } from "react";
import { asked_name, asked_of } from "../../lib/answers.ts";
import type { MonRow, Waiting } from "../../protocol/app.ts";
import { useMarks } from "./marks.ts";
import { useMonland } from "./monland.ts";

// waits: whether it still does
export type Kept = { mon: string; w: Waiting; waits: boolean };

type Seen = { sure: boolean; all: Map<string, Omit<Kept, "waits">> };

function name_of(w: Waiting): string {
  return w.$ === "ask" ? "ask/" + w.ask.id : w.$ === "card" ? "card/" + w.addon + "/" + w.key : asked_name(asked_of(w));
}

// what asks for a yes stands first, in the team's order, and then the oldest
function age(w: Waiting): number {
  return w.$ === "ask" || w.$ === "card" ? 0 : w.since;
}

// what waits on the user, each in the place it first had on this page: what no
// longer waits stays too, and what comes stands last
export function useKept(team: MonRow[], mine: (w: Waiting) => boolean = () => true): Kept[] {
  const pieces = useMonland((s) => s.pieces);
  const greeted = useMonland((s) => s.greeted);
  const marks = useMarks((s) => s.kept);
  const [seen, setSeen] = useState<Seen>({ sure: greeted, all: new Map() });
  const at = ({ mon, w }: Omit<Kept, "waits">) => mon + "/" + name_of(w);
  const live = new Map(team.flatMap((m) => m.waiting.filter(mine).map((w) => ({ mon: m.id, w }))).map((x) => [at(x), x]));
  const here = (w: Waiting) => w.$ === "own" || w.$ === "ask" || pieces.some((x) => x.addon === w.addon);
  const gone = !greeted ? [] : team.flatMap((m) => Object.values(marks[m.id]?.marks ?? {}).flatMap((mark) => (mark === undefined || !mine(mark.w) ? [] : [{ mon: m.id, w: mark.w }])));
  // the order made from this browser's copy is made again from what the server says
  const all = greeted && !seen.sure ? new Map<string, Omit<Kept, "waits">>() : seen.all;
  const fresh = [...live.values(), ...gone.filter((x) => !live.has(at(x)) && !all.has(at(x)))].filter((x) => JSON.stringify(all.get(at(x))) !== JSON.stringify(x));
  if (fresh.length > 0 || all !== seen.all) {
    setSeen({ sure: seen.sure || greeted, all: new Map([...all, ...fresh.toSorted((a, b) => age(a.w) - age(b.w)).map((x) => [at(x), x] as const)]) });
  }
  return [...seen.all.values()].map((x) => ({ ...x, waits: live.has(at(x)) })).filter((x) => x.waits || (here(x.w) && team.some((m) => m.id === x.mon)));
}
