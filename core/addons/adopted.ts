import { Disk } from "../disk/disk.ts";
import type { Old } from "../../protocol/addon.ts";

// marks: names each row as it is now, by whose it is
export type Adopted = { marks: Record<string, string>; old: Old[] };

// the rows of a table an earlier Monland kept, of the mons and submons still
// here, but those taken as they are now
export function adopted(table: string, whose: (id: string) => Omit<Old, "row"> | null, taken: Adopted["marks"]): Adopted {
  const db = Disk.open();
  const kept = db.query("select 1 from pragma_table_info(?) where name = 'whose'").get(table) === null ? [] : db.query("select * from \"" + table + "\" order by whose").all();
  const all = kept.flatMap((x) => {
    const row = x as Old["row"];
    const id = String(row.whose);
    const own = whose(id);
    const mark = Bun.hash(JSON.stringify(row)).toString(36);
    return own === null || taken[id] === mark ? [] : [{ id, mark, old: { ...own, row } }];
  });
  return { marks: Object.fromEntries(all.map(({ id, mark }) => [id, mark])), old: all.map(({ old }) => old) };
}
