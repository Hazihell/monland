import { z } from "zod";
import { Disk } from "../disk/disk.ts";
import type { MonId, SubmonId } from "../../lib/ids.ts";
import { DAY } from "../../lib/time.ts";
import { type EndedAsk, type EndedCount, RAN, type Ran } from "../../protocol/command.ts";

type Row = { device: string; ran: Ran };

const PAGE = 30;
const CUT_SHOWN = 3;

const ROW = z.object({ device: z.string(), ran: Disk.json(RAN) });
const COUNT = z.object({ mon: RAN.shape.mon, submon: RAN.shape.submon.nullable(), n: z.number(), cut: z.number(), last: z.number() });

const WORDS_ASKED = 5;

const from_json = (sql: string) => "(case when json_valid(ran) then " + sql + " end)";

const MADE = { submon: "text generated always as " + from_json("json_extract(ran, '$.submon')") + " virtual", cut: "integer generated always as " + from_json("json_extract(ran, '$.how.\"$\"') = 'cut'") + " virtual" };

const SAID = from_json("coalesce(json_extract(ran, '$.name'), '') || char(10) || json_extract(ran, '$.command')");

export namespace Ended {

  export function boot(): void {
    const db = Disk.open();
    db.run("create table if not exists ended_commands (id text primary key, mon text not null, at integer not null, device text not null, ran text not null)");
    const has = z.array(z.object({ name: z.string() })).parse(db.query("select name from pragma_table_xinfo('ended_commands')").all()).map((x) => x.name);
    Object.entries(MADE).filter(([name]) => !has.includes(name)).forEach(([name, as]) => db.run("alter table ended_commands add column " + name + " " + as));
    db.run("create index if not exists ended_by on ended_commands (at, mon, submon, cut)");
  }

  export function add(ran: Ran, device: string): void {
    Disk.open().query("insert or replace into ended_commands (id, mon, at, device, ran) values (?, ?, ?, ?, ?)").run(ran.id, ran.mon, ran.at, device, JSON.stringify(ran));
  }

  // a server that stays on starts again under the id that ended
  export function runs(ids: string[]): void {
    Disk.open().query("delete from ended_commands where id in (select value from json_each(?))").run(JSON.stringify(ids));
  }

  export function drop(mon: MonId): void {
    Disk.open().query("delete from ended_commands where mon = ?").run(mon);
  }

  export function limit(days: number): void {
    if (days > 0) {
      Disk.open().query("delete from ended_commands where at < ?").run(Date.now() - days * DAY);
    }
  }

  export function counts(since: number, mon: string | null, but: string[]): Array<Omit<EndedCount, "submon_name">> {
    const rows = Disk.open().query("select mon, submon, count(*) n, count(*) filter (where cut) cut, max(at) last from ended_commands where at >= ?1 and mon = coalesce(?2, mon) and id not in (select value from json_each(?3)) group by mon, submon").all(since, mon, JSON.stringify(but));
    return z.array(COUNT).parse(rows).map(({ submon, ...count }) => (submon === null ? count : { ...count, submon }));
  }

  export function cut(mon: string | null, but: string[]): { cut: Row[]; cuts: number } {
    const where = [{ sql: "cut and at >= ?", with: [Date.now() - DAY] }, mon === null ? ONE.all : ONE.mon(mon), ONE.not(but)];
    const { n } = z.object({ n: z.number() }).parse(Disk.open().query("select count(*) n from ended_commands where " + all_of(where)).get(...where.flatMap((w) => w.with)));
    return { cut: n === 0 ? [] : page(where, CUT_SHOWN), cuts: n };
  }

  export function row(id: string): Row | null {
    return page([{ sql: "id = ?", with: [id] }], 1).at(0) ?? null;
  }

  export function rows(ask: EndedAsk, but: string[]): { rows: Row[]; more: boolean } {
    if ("ids" in ask) {
      return { rows: ask.ids.flatMap((id) => row(id) ?? []), more: false };
    }
    const { before } = ask;
    const [where, fits] = asked(ask);
    where.push(ONE.not(but));
    const got = page(before === undefined ? where : [...where, { sql: "(at, id) < (?, ?)", with: [before.at, before.id] }], PAGE + 1, fits);
    return { rows: got.slice(0, PAGE), more: got.length > PAGE };
  }

}

type Where = { sql: string; with: Array<string | number | null> };

const ONE = {
  all : { sql: "true", with: [] },
  mon : (mon: string): Where => ({ sql: "mon = ?", with: [mon] }),
  not : (ids: string[]): Where => ({ sql: "id not in (select value from json_each(?))", with: [JSON.stringify(ids)] }),
  by  : (submon: SubmonId | null): Where => ({ sql: "submon is ?", with: [submon] }),
};

function asked(ask: Exclude<EndedAsk, { ids: string[] }>): [Where[], ((ran: Ran) => boolean)?] {
  if ("by" in ask) {
    return [[ONE.mon(ask.by.mon), ONE.by(ask.by.submon), { sql: "at >= ?", with: [ask.since] }]];
  }
  const theirs = ask.mon === undefined ? ONE.all : ONE.mon(ask.mon);
  if ("cut" in ask) {
    return [[{ sql: "cut and at >= ?", with: [Date.now() - DAY] }, theirs]];
  }
  const words = new Map(ask.words.split(/\s+/).filter((word) => word !== "").map((word) => [word.toLowerCase(), word]));
  // the first is only quicker: most rows aren't unpacked for the second
  const where = [...words.values()].slice(0, WORDS_ASKED).flatMap((word) => [{ sql: "ran like ? escape '\\'", with: [like(JSON.stringify(word).slice(1, -1))] }, { sql: SAID + " like ? escape '\\'", with: [like(word)] }]);
  return [[theirs, ...where], ({ name = "", command }) => {
    const said = (name + "\n" + command).toLowerCase();
    return [...words.keys()].every((word) => said.includes(word));
  }];
}

// SQLite knows only a to z in both cases: any other letter fits any
function like(word: string): string {
  return "%" + word.replace(/[\\%_]/g, "\\$&").replace(/[^\0-\x7f]/gu, "_") + "%";
}

const all_of = (where: Where[]) => where.map((w) => w.sql).join(" and ");

function page(where: Where[], most: number, fits: (ran: Ran) => boolean = () => true): Row[] {
  const found: Row[] = [];
  const rows = Disk.open().query("select id, device, ran from ended_commands where " + all_of(where) + " order by at desc, id desc").iterate(...where.flatMap((w) => w.with));
  for (const x of rows) {
    found.push(...Disk.readable([x], (got) => Disk.row("ended_commands", ROW, got)).filter(({ ran }) => fits(ran)));
    if (found.length === most) {
      break;
    }
  }
  return found;
}
