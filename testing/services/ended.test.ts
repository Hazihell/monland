import "../home.ts";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { DIR } from "../home.ts";
import { Running } from "../../core/running/running.ts";
import { Team } from "../../core/team/team.ts";
import { Tools } from "../../core/tools/tools.ts";
import type { MonId, SubmonId } from "../../lib/ids.ts";
import { parse } from "../../lib/json.ts";
import type { EndedAsk, EndedPage, Ran, RunningPage } from "../../protocol/command.ts";
import { mon_id } from "../ids.ts";

const HOUR = 3600e3;
const NOW = Date.now();
const submon = (id: string) => id as SubmonId;
const [KI, OLA, WORDS, CUTS, BROKEN] = ["ki", "ola", "words", "cuts", "broken"].map(mon_id);

const ran = (id: string, mon: MonId, more: Partial<Ran> = {}): Ran => ({ id, mon, name: "Look at " + id, command: "cat " + id, cwd: "/home/ana/shop", since: NOW - HOUR - 5000, at: NOW - HOUR, how: { $: "exit", code: 0 }, ...more });

const old = new Database(DIR + "/monland.db", { create: true });
old.run("create table ended_commands (id text primary key, mon text not null, at integer not null, device text not null, ran text not null)");
const theirs = ran("before", OLA, { submon: submon("old"), how: { $: "cut" } });
old.query("insert into ended_commands values (?, ?, ?, ?, ?)").run(theirs.id, theirs.mon, theirs.at, "", JSON.stringify(theirs));
old.query("insert into ended_commands values ('half', 'words', ?, '', '{\"id\": \"half\", \"name\": \"Half a price')").run(NOW - HOUR);
old.query("insert into ended_commands values ('only', 'broken', ?, '', '{')").run(NOW - HOUR);
old.close();

Team.open();
const TOOLS = Tools.serve({ note: () => {}, change: () => {}, off: () => [], task_index: () => 0, who: () => "", taken: () => false }, []);
const none = () => Promise.resolve(null);
Running.boot({ tools: TOOLS, meter: { uses: none, shares: none, spent: () => {} }, submon: (id) => "submon " + id, tell: () => {}, unstopped: () => {}, recounted: () => {} });

async function get(at: string): Promise<{ status: number; text: string }> {
  const url = new URL("http://monland" + at);
  const route = Running.ROUTES.find((r) => r.path.test(url.pathname));
  const res = await route?.run(new Request(url), url.pathname, TOOLS);
  return { status: res?.status ?? 0, text: await res?.text() ?? "" };
}

const listed = async (since: number, mon: MonId) => parse((await get("/api/running?since=" + since + "&mon=" + mon)).text) as RunningPage;
const ended = async (ask: EndedAsk) => parse((await get("/api/ended?ask=" + encodeURIComponent(JSON.stringify(ask)))).text) as EndedPage;
const ids = ({ rows }: EndedPage) => rows.map((row) => row.id);

async function all(ask: Exclude<EndedAsk, { ids: string[] }>): Promise<string[][]> {
  const pages: string[][] = [];
  for (let before: { at: number; id: string } | undefined, more = true; more;) {
    const page = await ended({ ...ask, before });
    pages.push(ids(page));
    [before, more] = [page.rows.at(-1), page.more];
  }
  return pages;
}

test("a day of 1,107 ended commands of 21 is counted by who ran them, in an answer under 10 kB, and each one's come 30 at a time, newest first, none twice or missing though many ended at the same moment", async () => {
  for (let i = 0; i < 1107; i++) {
    const by = i % 21;
    Running.ended(ran("day-" + i, KI, { submon: by === 0 ? undefined : submon("s" + by), at: NOW - HOUR + Math.floor(i / 100), command: "echo " + "rooms ".repeat(300), how: i === 22 ? { $: "cut" } : { $: "exit", code: i % 2 } }), "");
  }
  Running.ended(ran("day-before", KI, { since: NOW - 30 * HOUR, at: NOW - 26 * HOUR }), "");

  expect((await get("/api/running?since=" + (NOW - 2 * HOUR) + "&mon=" + KI)).text.length).toBeLessThan(10_000);
  const { counts } = await listed(NOW - 2 * HOUR, KI);
  expect(counts.length).toBe(21);
  expect(counts.reduce((n, c) => n + c.n, 0)).toBe(1107);
  expect(counts.find((c) => c.submon === undefined)).toEqual({ mon: KI, n: 53, cut: 0, last: NOW - HOUR + 10 });
  expect(counts.find((c) => c.submon === "s1")).toEqual({ mon: KI, submon: submon("s1"), submon_name: "submon s1", n: 53, cut: 1, last: NOW - HOUR + 10 });

  const pages = await all({ by: { mon: KI, submon: submon("s1") }, since: NOW - 2 * HOUR });
  expect(pages.map((page) => page.length)).toEqual([30, 23]);
  expect(new Set(pages.flat()).size).toBe(53);
  expect(pages.flat().every((id) => Number(id.slice(4)) % 21 === 1)).toBe(true);
  const { rows } = await ended({ by: { mon: KI, submon: null }, since: NOW - 2 * HOUR });
  expect(rows.map((row) => row.at)).toEqual(rows.map((row) => row.at).toSorted((a, b) => b - a));
  expect(rows.some((row) => row.id === "day-before")).toBe(false);
  expect(Object.keys(rows[0]).filter((key) => key === "command" || key === "cwd")).toEqual([]);
});

test("what an earlier version kept is counted too, by who ran it and as cut off, beside a row whose text broke off", async () => {
  expect((await listed(NOW - 2 * HOUR, OLA)).counts).toEqual([{ mon: OLA, submon: submon("old"), submon_name: "submon old", n: 1, cut: 1, last: NOW - HOUR }]);
});

test("a mon with nothing but a row that broke off has its count, and no cut", async () => {
  expect((await listed(NOW - 2 * HOUR, BROKEN)).counts).toEqual([{ mon: BROKEN, n: 1, cut: 0, last: NOW - HOUR }]);
});

test("a command's end is found by its id whatever its computer's clock said and however late it came, and one that isn't there yet is left out", async () => {
  expect(ids(await ended({ ids: ["slow-clock"] }))).toEqual([]);
  Running.ended(ran("slow-clock", OLA, { since: NOW - 50 * HOUR, at: NOW - 49 * HOUR }), "laptop");
  const { rows } = await ended({ ids: ["slow-clock", "nowhere"] });
  expect(rows.map(({ id, device, at }) => [id, device, at])).toEqual([["slow-clock", "laptop", NOW - 49 * HOUR]]);
});

test("a command is found by words in its name or its text, in either case and with any letters, back to all that is kept, of everyone or of one mon", async () => {
  const kept: Array<[string, Partial<Ran>]> = [
    ["w1", { name: "Search for the old PRICE field", command: "grep -r rate src" }],
    ["w2", { name: "Tests", command: "bun test 'the \"price\" list'\n", at: NOW - 13 * 24 * HOUR }],
    ["w3", { name: "Preço em São Paulo", command: "echo É" }],
    ["w4", { name: "Half off", command: "echo 50% of_all" }],
    ["w5", { name: undefined, command: "echo 505 of all", cwd: "/home/price" }],
  ];
  kept.forEach(([id, more]) => Running.ended(ran(id, WORDS, { since: NOW - 20 * 24 * HOUR, ...more }), ""));
  Running.ended(ran("w6", OLA, { name: "Price of another mon" }), "");
  const find = async (words: string, mon?: MonId) => ids(await ended({ words, mon }));

  expect(await find("price", WORDS)).toEqual(["w1", "w2"]);
  expect(await find("price")).toEqual(["w6", "w1", "w2"]);
  expect(await find("rate old", WORDS)).toEqual(["w1"]);
  expect(await find("\"price\"", WORDS)).toEqual(["w2"]);
  expect([await find("PREÇO", WORDS), await find("são", WORDS), await find("é", WORDS), await find("preÿo", WORDS)]).toEqual([["w3"], ["w3"], ["w3"], []]);
  expect([await find("50%", WORDS), await find("of_", WORDS)]).toEqual([["w4"], ["w4"]]);
  expect(await find("nowhere", WORDS)).toEqual([]);
  expect([await find("price ".repeat(900) + "old", WORDS), await find("price ".repeat(900) + "new", WORDS)]).toEqual([["w1"], []]);
  expect((await ended({ words: "price" })).days).toBe(14);
  expect((await get("/api/ended?ask=" + encodeURIComponent(JSON.stringify({ words: "  " })))).status).toBe(400);
});

test("a search of 900 words doesn't hold the server up", async () => {
  const at = performance.now();
  expect(ids(await ended({ words: "rooms ".repeat(899) + "echo", mon: KI }))).toHaveLength(30);
  expect(ids(await ended({ words: "rooms ".repeat(899) + "zebra", mon: KI }))).toEqual([]);
  expect(ids(await ended({ words: Array.from({ length: 899 }, (_, i) => "rooms ".slice(i % 5, 5)).join(" ") + " echo rooms zebra", mon: KI }))).toEqual([]);
  expect(performance.now() - at).toBeLessThan(1500);
});

test("those cut off in the last 24 hours are told with the newest 3, last night's too, and the rest come when asked for", async () => {
  [1, 2, 3, 20, 25].forEach((hours) => Running.ended(ran("cut-" + hours, CUTS, { since: NOW - 40 * HOUR, at: NOW - hours * HOUR, how: { $: "cut" } }), ""));
  const page = await listed(NOW, CUTS);
  expect([page.counts, page.cut.map((row) => row.id), page.cuts]).toEqual([[], ["cut-1", "cut-2", "cut-3"], 4]);
  expect(await all({ cut: true, mon: CUTS })).toEqual([["cut-1", "cut-2", "cut-3", "cut-20"]]);
});
