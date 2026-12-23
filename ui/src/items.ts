import type * as View from "./view.ts";

type Line = Extract<View.Row, { $: "Line" }>;
type Mind = Extract<View.Row, { $: "Mind" }>;

// a run of finished tool calls and thoughts, shown as one line saying what
// was done: opened, they follow it one by one
export type Work = { $: "Work"; id: string; lines: Line[]; thoughts: number; open: boolean };

// the timeline's items: an opened fold's rows come flat after its head,
// one level deeper, so a long opened fold is drawn row by row as any other
export type Item = { key: string; depth: number; row: View.Row | Work };

const RUN = 2;

// run: the run the rows end in, left out of items, as what streams in may
// join it; seen: the counts of the items' keys
type Stored = { items: Item[]; seen: ReadonlyMap<string, number>; run: View.Row[] };

// open: the calls whose run is open
export function items_of(rows: View.Row[], open: ReadonlySet<number | null>): Stored {
  const at = rows.findLastIndex((row) => !done(row)) + 1;
  const seen = new Map<string, number>();
  return { items: items_made(rows.slice(0, at), open, seen), seen, run: rows.slice(at) };
}

export function items_live(tail: View.Row[], open: ReadonlySet<number | null>, stored: Stored): Item[] {
  return items_made([...stored.run, ...tail], open, new Map(stored.seen));
}

function done(row: View.Row | undefined): row is Line | Mind {
  return (row?.$ === "Line" && row.phase === undefined) || (row?.$ === "Mind" && !row.going);
}

function items_made(rows: View.Row[], open: ReadonlySet<number | null>, seen: Map<string, number>): Item[] {
  const out: Item[] = [];
  const key = (base: string) => {
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return base + "." + n;
  };
  const one = (row: View.Row, depth: number) => {
    const id = row.$ === "Sum" || row.$ === "Box" ? row.id + "+" + row.n : row.$ === "Cap" ? "" : String(row.id);
    out.push({ key: key(row.$ + id), depth, row });
  };
  const walk = (list: View.Row[], depth: number) => {
    for (let k = 0; k < list.length; k++) {
      const row = list[k];
      const run: Array<Line | Mind> = [];
      for (let next = list[k]; done(next); next = list[k + run.length]) {
        run.push(next);
      }
      const lines = run.filter((part) => part.$ === "Line");
      if (run.length >= RUN && lines.length > 0) {
        const id = "w" + String(lines[0].id) + "d" + depth;
        const opened = lines.some((line) => open.has(line.id));
        out.push({ key: key(id), depth, row: { $: "Work", id, lines, thoughts: run.length - lines.length, open: opened } });
        opened && run.forEach((part) => one(part, depth + 1));
        k += run.length - 1;
      } else {
        one(row, depth);
        row.$ === "Box" && walk(row.rows, depth + 1);
      }
    }
  };
  walk(rows, 0);
  return out;
}
