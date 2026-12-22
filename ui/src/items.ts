import type * as View from "./view.ts";

type Line = Extract<View.Row, { $: "Line" }>;

// a run of finished tool calls, shown as one line saying what was done:
// opened, its calls follow it one by one
export type Work = { $: "Work"; id: string; lines: Line[]; open: boolean };

// the timeline's items: an opened fold's rows come flat after its head,
// one level deeper, so a long opened fold is drawn row by row as any other
export type Item = { key: string; depth: number; row: View.Row | Work };

const RUN = 2;

// after: the counts of the keys of the items before these, which a key
// made here goes on from
export function items_of(rows: View.Row[], open: ReadonlySet<string>, after?: Map<string, number>): { items: Item[]; seen: Map<string, number> } {
  const seen = new Map(after);
  const out: Item[] = [];
  const key = (base: string) => {
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return base + "." + n;
  };
  const one = (row: View.Row, depth: number) => {
    const id = row.$ === "Sum" || row.$ === "Box" ? row.id + "+" + row.n : row.$ === "Mind" ? row.after : row.$ === "Cap" ? "" : String(row.id);
    out.push({ key: key(row.$ + id), depth, row });
  };
  const walk = (list: View.Row[], depth: number) => {
    for (let k = 0; k < list.length; k++) {
      const row = list[k];
      const run: Line[] = [];
      for (let next = list[k + run.length]; next?.$ === "Line" && next.phase === undefined; next = list[k + run.length]) {
        run.push(next);
      }
      if (run.length >= RUN) {
        const id = "w" + String(run[0]?.id) + "d" + depth;
        out.push({ key: key(id), depth, row: { $: "Work", id, lines: run, open: open.has(id) } });
        open.has(id) && run.forEach((line) => one(line, depth + 1));
        k += run.length - 1;
      } else {
        one(row, depth);
        row.$ === "Box" && walk(row.rows, depth + 1);
      }
    }
  };
  walk(rows, 0);
  return { items: out, seen };
}
