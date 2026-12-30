import { expect, test } from "bun:test";
import { uses } from "../../lib/figures.ts";
import { failed, going, going_and_waiting_said, going_said, type Group, inside, let_go, type Look, looked, reordered, tree, trouble_said } from "../../lib/tree.ts";
import type { SubmonRow } from "../../protocol/app.ts";
import type { EndedRow, Reading, RunningRow, Shares, Uses } from "../../protocol/command.ts";
import { mon_id, submon_id } from "../ids.ts";

const [ATLAS, NOVA] = [mon_id("atlas"), mon_id("nova")];
const [CHANGE, LEAD, FORM, GONE] = [submon_id("change"), submon_id("lead"), submon_id("form"), submon_id("gone")];
const GB = 2 ** 30;

const use = (percent: number, gb: number): Uses => ({ cpu: percent / 100, memory: gb * GB });
const command = (id: string, mon: typeof ATLAS, its: Uses | null, more: Partial<RunningRow> = {}): RunningRow => ({ id, mon, name: id, device: "", since: 0, use: its, last: "", ...more });
const alone = (id: typeof LEAD, more: Partial<SubmonRow> = {}): SubmonRow => ({
  id, name: id, mon: ATLAS, lead: "", branch: "", task: "", model: "", effort: "", script: "", status: "running", limited: null, until: null, meter: null, last: "", tool: false, started: 0, ended: null, at: 0, untold: false, next: null, ...more,
});
const crew = (id: typeof ATLAS, ...submons: SubmonRow[]) => ({ id, busy: false, submons });
const answering = (id: typeof ATLAS) => ({ ...crew(id), busy: true });
const made = (shares: Shares | null, rows: Array<RunningRow | EndedRow>, crews: Array<ReturnType<typeof crew>>) => tree(shares, rows, crews, crews.flatMap((c) => c.submons));

const said = (its: Uses | null | undefined) => (its === null || its === undefined ? null : uses(its).join(" ").replace(/ CPU| GB/g, ""));
const shown = (row: RunningRow | EndedRow) => [row.id, "use" in row ? said(row.use) : "ended"];
const drawn = ({ id, uses: its, rest, submons, commands }: Group): unknown => ({ [id]: said(its), in: [...submons.map(drawn), ...commands.map(shown)], rest: said(rest) });

test("what is in a group adds up to it: its submons, its commands and the rest of its own; the mons, Monland and the others to the computer", () => {
  const shares: Shares = {
    ...use(78, 12.4),
    mons    : [{ mon: ATLAS, ...use(49, 6.5), submons: [{ submon: CHANGE, ...use(17, 2.1) }] }, { mon: NOVA, ...use(6, 1.5), submons: [] }],
    monland : use(4, 0.4), others: use(19, 4),
  };
  const got = made(shares, [command("tests", ATLAS, use(15, 1.5), { submon: CHANGE }), command("check", ATLAS, use(28, 3.1))], [crew(ATLAS, alone(CHANGE)), crew(NOVA)]);
  expect(got.mons.map(drawn)).toEqual([
    { atlas: "49% 6.5", in: [{ change: "17% 2.1", in: [["tests", "15% 1.5"]], rest: "2% 0.6" }, ["check", "28% 3.1"]], rest: "4% 1.3" },
    { nova: "6% 1.5", in: [], rest: "6% 1.5" },
  ]);
  expect([got.monland, got.others].map(said)).toEqual(["4% 0.4", "19% 4.0"]);
});

test("figures that don't come out whole are rounded so that they still add up, at every depth", () => {
  const third = use(100 / 3, 1 / 3);
  const got = made({ ...use(100, 1), mons: [{ mon: ATLAS, ...third, submons: [{ submon: CHANGE, ...use(100 / 6, 1 / 6) }] }, { mon: NOVA, ...third, submons: [] }], monland: third, others: use(0, 0) },
    [command("a", ATLAS, use(5.4, 0.04), { submon: CHANGE }), command("b", ATLAS, use(5.4, 0.04), { submon: CHANGE })], [crew(ATLAS, alone(CHANGE)), crew(NOVA)]);
  expect(got.mons.map(drawn)).toEqual([
    { atlas: "34% 0.4", in: [{ change: "17% 0.2", in: [["a", "6% 0.1"], ["b", "5% <0.1"]], rest: "6% 0.1" }], rest: "17% 0.2" },
    { nova: "33% 0.3", in: [], rest: "33% 0.3" },
  ]);
  expect(said(got.monland)).toBe("33% 0.3");
});

test("commands measured above who runs them are cut to it, and leave its own at nothing", () => {
  const got = made({ ...use(50, 8), mons: [{ mon: NOVA, ...use(20, 2), submons: [] }], monland: use(1, 1), others: use(29, 5) }, [command("a", NOVA, use(30, 1)), command("b", NOVA, use(10, 3))], [crew(NOVA)]);
  expect(got.mons.map(drawn)).toEqual([{ nova: "20% 2.0", in: [["a", "15% 0.5"], ["b", "5% 1.5"]], rest: "<1% <0.1" }]);
});

test("a lead has its submons' and their commands' figures in its own", () => {
  const got = made({ ...use(40, 4), mons: [{ mon: ATLAS, ...use(14, 2.2), submons: [{ submon: FORM, ...use(8, 1.1) }, { submon: LEAD, ...use(1, 0.6) }] }], monland: use(6, 0.8), others: use(20, 1) },
    [command("form-tests", ATLAS, use(6, 0.6), { submon: FORM })], [crew(ATLAS, alone(FORM, { lead: LEAD }), alone(LEAD))]);
  expect(got.mons.map(drawn)).toEqual([
    { atlas: "14% 2.2", in: [{ lead: "9% 1.7", in: [{ form: "8% 1.1", in: [["form-tests", "6% 0.6"]], rest: "2% 0.5" }], rest: "1% 0.6" }], rest: "5% 0.5" },
  ]);
});

test("a command on another computer and one that ended count in no sum, and one whose submon is gone is its mon's", () => {
  const ended: EndedRow = { id: "over", mon: NOVA, name: "over", device: "", since: 0, at: 1, how: { $: "exit", code: 0 } };
  const rows = [command("far", NOVA, use(90, 9), { device: "laptop" }), command("off", NOVA, null, { device: "laptop", away: true }), command("left", NOVA, use(5, 1), { submon: GONE }), ended];
  const got = made({ ...use(10, 3), mons: [{ mon: NOVA, ...use(6, 1.5), submons: [{ submon: GONE, ...use(2, 0.5) }] }], monland: use(0, 0), others: use(4, 1.5) }, rows, [crew(NOVA)]);
  expect(got.mons.map(drawn)).toEqual([{ nova: "6% 1.5", in: [["far", "90% 9.0"], ["off", null], ["left", "5% 1.0"], ["over", "ended"]], rest: "1% 0.5" }]);
});

test("where a computer can't tell who uses what, the groups are there without figures; one at rest has none either", () => {
  const rows = [command("import", NOVA, null)];
  expect(made(null, rows, [crew(NOVA)])).toEqual({ mons: [{ id: NOVA, busy: false, uses: null, rest: null, submons: [], commands: rows }], monland: null, others: null });
  const got = made({ ...use(3, 1), mons: [], monland: use(1, 0.5), others: use(2, 0.5) }, [], [crew(ATLAS, alone(CHANGE))]);
  expect(got.mons.map(drawn)).toEqual([{ atlas: null, in: [{ change: null, in: [], rest: null }], rest: null }]);
});

const HOUR = 3600e3;
const NOW = 100 * HOUR;
const EMPTY: Look = { mons: [], submons: [], most: [], own: [], order: [] };
const pc = (temp: number, taken = 0.5): Reading => ({ temp, cpu: 0.9, memory: { total: 32 * GB, free: 32 * GB * (1 - taken) }, disk: { total: 100, used: 99, free: 1 } });
const COOL = { shares: null, pc: pc(60) };
const GONE_MON = mon_id("gone mon");
const commands_of = ({ order }: Look, rows: RunningRow[]) => order.filter((id) => rows.some((row) => row.id === id));
const names = ({ mons, submons }: Look): unknown => [mons, submons.map((w) => w.id)];

test("what stands in the lists: a submon at work, one that failed in the last 24 hours, and a done one while a command, a submon or a timer of its own goes on; not a mon at rest, nor one with a timer only", () => {
  const over = { status: "done" as const, ended: NOW - HOUR };
  const team = [
    crew(ATLAS, alone(CHANGE, { started: 5 }), alone(LEAD, { ...over, started: 1 }), alone(FORM, { lead: LEAD, started: 7 }), alone(submon_id("rests"), over),
      alone(submon_id("failed"), { status: "failed", ended: NOW - 23 * HOUR, started: 2 }), alone(submon_id("long ago"), { status: "failed", ended: NOW - 25 * HOUR }), alone(submon_id("left one"), { ...over, started: 3 })),
    crew(NOVA, alone(submon_id("wakes"), { ...over, mon: NOVA, next: NOW + HOUR, started: 9 })),
    crew(mon_id("rests")),
  ];
  expect(names(looked(EMPTY, team, [command("server", ATLAS, null, { submon: submon_id("left one") })], COOL, NOW))).toEqual([[ATLAS], [LEAD, "failed", "left one", CHANGE, FORM, "wakes"]]);
});

test("while someone looks each keeps its place, what comes is last, and what is over stays until it is let go of", () => {
  const first = looked(EMPTY, [crew(ATLAS, alone(CHANGE, { started: 5 }), alone(LEAD, { started: 6 })), crew(NOVA)], [], COOL, NOW);
  const team = [crew(NOVA), crew(ATLAS, alone(FORM, { started: 2 }), alone(CHANGE, { started: 9, status: "done", ended: NOW }))];
  const then = looked(first, team, [command("import", NOVA, null)], COOL, NOW);
  expect(names(then)).toEqual([[ATLAS, NOVA], [CHANGE, LEAD, FORM]]);
  expect(then.submons.map((w) => w.archived === true)).toEqual([false, true, false]);
  expect(names(let_go(then, team, [], NOW, () => false))).toEqual([[ATLAS], [FORM]]);
  expect(names(let_go(then, team, [], NOW, (id) => id === LEAD))).toEqual([[ATLAS], [LEAD, FORM]]);
  expect(names(let_go(then, team, [], NOW, (id) => id === NOVA))).toEqual([[ATLAS, NOVA], [FORM]]);
});

test("as someone comes mons, submons and commands stand heaviest first, by the larger of their shares of the CPU and the memory; what has no figures is last, as it began", () => {
  const shares: Shares = {
    ...use(90, 20),
    mons    : [{ mon: ATLAS, ...use(24, 6), submons: [{ submon: LEAD, ...use(1, 0.2) }, { submon: FORM, ...use(9, 0.5) }, { submon: CHANGE, ...use(3, 2.1) }] }, { mon: NOVA, ...use(5, 9), submons: [] }],
    monland : use(1, 1), others: use(64, 4),
  };
  const team = [
    crew(mon_id("rests")), crew(ATLAS, alone(CHANGE, { started: 3 }), alone(GONE, { started: 1, status: "failed", ended: NOW }), alone(LEAD, { started: 5 }), alone(FORM, { lead: LEAD, started: 4 }), alone(submon_id("waits"), { started: 2 })),
    crew(NOVA),
  ];
  const rows = [
    command("quiet", ATLAS, use(0, 0)), command("away", ATLAS, null, { since: 1, device: "laptop", away: true }), command("sum", ATLAS, use(4, 0.1), { since: 2 }), command("far", ATLAS, use(3, 30), { since: 3, device: "laptop" }),
    command("big", ATLAS, use(1, 2), { since: 4 }), command("same", ATLAS, use(4, 0.1), { since: 5 }),
    command("left small", GONE_MON, use(1, 1), { since: 7 }), command("left", GONE_MON, use(4, 1), { since: 8 }),
    command("import", NOVA, use(1, 1), { since: 6 }),
  ];
  const look = looked(EMPTY, team, rows, { shares, pc: pc(60) }, NOW);
  expect(names(look)).toEqual([[NOVA, ATLAS], [LEAD, FORM, CHANGE, GONE, "waits"]]);
  expect([ATLAS, GONE_MON].map((mon) => commands_of(look, rows.filter((row) => row.mon === mon)))).toEqual([["big", "sum", "same", "far", "quiet", "away"], ["left", "left small"]]);
});

test("the order holds while the figures change, and what comes is last, the heaviest of it first; a group that is opened has what is in it in a new order, and nothing else moves", () => {
  const figures = (change: number, lead: number, nova: number): Shares => ({ ...use(90, 9), mons: [{ mon: ATLAS, ...use(change + lead + 50, 3), submons: [{ submon: CHANGE, ...use(change, 1) }, { submon: LEAD, ...use(lead, 1) }] }, { mon: NOVA, ...use(nova, 1), submons: [] }], monland: use(0, 0), others: use(0, 0) });
  const team = [crew(ATLAS, alone(CHANGE), alone(LEAD)), crew(NOVA)];
  const mine = (...cpu: number[]) => cpu.map((n, i) => command("abcdef"[i], ATLAS, use(n, 0.1), i < 2 ? { submon: CHANGE } : {}));
  const first = looked(EMPTY, team, mine(5, 9, 1, 2), { shares: figures(20, 10, 5), pc: pc(60) }, NOW);
  expect([names(first), commands_of(first, mine(5, 9, 1, 2))]).toEqual([[[ATLAS], [CHANGE, LEAD]], ["b", "a", "d", "c"]]);

  const rows = [...mine(50, 1, 40, 4, 3, 30), command("import", NOVA, use(60, 1))];
  const now = { shares: figures(55, 80, 90), pc: pc(60) };
  const then = looked(first, [crew(NOVA), crew(ATLAS, alone(FORM), alone(LEAD), alone(CHANGE))], rows, now, NOW);
  expect([names(then), commands_of(then, rows)]).toEqual([[[ATLAS, NOVA], [CHANGE, LEAD, FORM]], ["b", "a", "d", "c", "import", "f", "e"]]);

  const atlas = tree(now.shares, rows, [crew(ATLAS)], then.submons).mons[0];
  const change = atlas.submons.flatMap((s) => (s.id === CHANGE ? [s] : []))[0];
  expect(commands_of(reordered(then, change, pc(60)), rows)).toEqual(["d", "c", "import", "f", "e", "a", "b"]);
  expect(names(reordered(then, change, pc(60)))).toEqual([[ATLAS, NOVA], [CHANGE, LEAD, FORM]]);
  expect(names(reordered(then, atlas, pc(60)))).toEqual([[ATLAS, NOVA], [LEAD, CHANGE, FORM]]);
  expect(commands_of(reordered(then, atlas, pc(60)), rows)).toEqual(["import", "a", "c", "f", "d", "e", "b"]);
});

test("what was let go of and comes back is last, like anything new", () => {
  const team = [crew(ATLAS, alone(CHANGE), alone(LEAD, { started: 1 })), crew(NOVA)];
  const both = [command("a", ATLAS, null), command("b", ATLAS, null, { since: 1 }), command("import", NOVA, null)];
  const first = looked(EMPTY, team, both, COOL, NOW);
  const rests = [crew(ATLAS, alone(CHANGE, { status: "done", ended: NOW }), alone(LEAD, { started: 1 })), crew(NOVA)];
  const left = looked(let_go(looked(first, rests, both, COOL, NOW), rests, both.slice(1), NOW, () => false), rests, both.slice(1), COOL, NOW);
  const again = looked(left, team, both, COOL, NOW);
  expect([names(again), commands_of(again, both)]).toEqual([[[ATLAS, NOVA], [LEAD, CHANGE]], ["import", "b", "a"]]);
});

test("a mon that only answers stands with the others, heaviest first; one that starts while someone looks is last", () => {
  const shares = { ...use(60, 9), mons: [{ mon: ATLAS, ...use(5, 1), submons: [] }, { mon: NOVA, ...use(30, 2), submons: [] }], monland: use(1, 1), others: use(24, 5) };
  const check = [command("check", ATLAS, null)];
  expect(names(looked(EMPTY, [crew(ATLAS), answering(NOVA)], check, { shares, pc: pc(60) }, NOW))).toEqual([[NOVA, ATLAS], []]);
  const first = looked(EMPTY, [crew(ATLAS), crew(NOVA)], check, { shares, pc: pc(60) }, NOW);
  expect(names(first)).toEqual([[ATLAS], []]);
  expect(names(looked(first, [crew(ATLAS), answering(NOVA)], check, { shares, pc: pc(60) }, NOW))).toEqual([[ATLAS, NOVA], []]);
});

test("a mon that answered keeps its place through a command and another answer, until it is let go of at rest", () => {
  const [rests, answers] = [[crew(ATLAS), crew(NOVA)], [crew(ATLAS), answering(NOVA)]];
  const [check, late] = [command("check", ATLAS, null), command("late", NOVA, null)];
  let look = looked(EMPTY, answers, [], COOL, NOW);
  for (const [team, ...rows] of [[rests, check], [answers, check], [rests, check, late], [rests, check]] as const) {
    look = looked(look, team, rows, COOL, NOW);
    expect(names(look)).toEqual([[NOVA, ATLAS], []]);
  }
  expect(names(let_go(look, answers, [check], NOW, () => false))).toEqual([[NOVA, ATLAS], []]);
  expect(names(let_go(look, rests, [check], NOW, () => false))).toEqual([[ATLAS], []]);
});

const share = (mons: Shares["mons"], monland = use(4, 1), others = use(7, 2)): Shares => ({ ...use(97, 29), mons, monland, others });
const heavy = (shares: Shares | null, rows: RunningRow[], reading: Reading) => looked(EMPTY, [crew(ATLAS, alone(CHANGE)), crew(NOVA)], rows, { shares, pc: reading }, NOW).most;

test("from 85 degrees the one thing that uses the most CPU in the mon that does is trouble, from 90% of memory the same for memory: a command, a submon whose use is spread, or the mon itself", () => {
  const shares = share([{ mon: ATLAS, ...use(80, 9), submons: [{ submon: CHANGE, ...use(30, 6) }] }, { mon: NOVA, ...use(6, 17), submons: [] }]);
  const rows = [command("check", ATLAS, use(47, 2)), command("a", ATLAS, use(12, 2), { submon: CHANGE }), command("b", ATLAS, use(12, 2), { submon: CHANGE })];
  expect(heavy(shares, rows, pc(85))).toEqual([{ $: "most", of: "cpu", mon: ATLAS, id: "check" }]);
  expect(heavy(shares, rows, pc(84))).toEqual([]);
  expect(heavy(shares, rows, pc(60, 0.9))).toEqual([{ $: "most", of: "memory", mon: NOVA, id: NOVA }]);
  expect(heavy(shares, rows, pc(90, 0.95)).map((x) => x.id)).toEqual(["check", NOVA]);
  expect(heavy(shares, rows.slice(1), pc(90))).toEqual([{ $: "most", of: "cpu", mon: ATLAS, id: ATLAS }]);
  const spread = share([{ mon: ATLAS, ...use(40, 9), submons: [{ submon: CHANGE, ...use(30, 6) }] }]);
  expect(heavy(spread, rows.slice(1), pc(90))).toEqual([{ $: "most", of: "cpu", mon: ATLAS, id: CHANGE }]);
  expect(heavy(spread, [command("a", ATLAS, use(25, 2), { submon: CHANGE })], pc(90))).toEqual([{ $: "most", of: "cpu", mon: ATLAS, id: "a" }]);
});

test("a mon with nothing at work has a row while it uses the most, after the others", () => {
  const shares = share([{ mon: NOVA, ...use(60, 2), submons: [] }]);
  const first = looked(EMPTY, [crew(NOVA), crew(ATLAS)], [command("check", ATLAS, null)], { shares, pc: pc(60) }, NOW);
  expect(names(first)).toEqual([[ATLAS], []]);
  expect(names(looked(first, [crew(NOVA), crew(ATLAS)], [command("check", ATLAS, null)], { shares, pc: pc(88) }, NOW))).toEqual([[ATLAS, NOVA], []]);
});

test("no mon is trouble when Monland or other programs show more than it does, when none uses anything, or when nothing tells who uses what", () => {
  const mons = [{ mon: ATLAS, ...use(30, 9), submons: [] }];
  expect(heavy(share(mons, use(31, 1)), [], pc(90))).toEqual([]);
  expect(heavy(share(mons, use(4, 1), use(60, 2)), [], pc(90))).toEqual([]);
  expect(heavy(share([{ mon: ATLAS, ...use(30.4, 9), submons: [] }], use(4, 1), use(29.6, 2)), [], pc(90)).map((x) => x.id)).toEqual([ATLAS]);
  expect(heavy({ ...use(0, 12), mons: [{ mon: ATLAS, ...use(0, 9), submons: [] }], monland: use(0, 1), others: use(0, 2) }, [], pc(90))).toEqual([]);
  expect(heavy(null, [command("check", ATLAS, null)], pc(90, 0.95))).toEqual([]);
});

test("a submon says how many of its commands wait for room, a lead its submons' too", () => {
  const waits = { waits: true };
  const [lead] = made(null, [command("a", ATLAS, null, { submon: FORM }), command("b", ATLAS, null, { submon: FORM, ...waits }), command("c", ATLAS, null, { submon: LEAD, ...waits })], [crew(ATLAS, alone(LEAD), alone(FORM, { lead: LEAD }))]).mons[0].submons;
  expect([lead.submons[0], lead].map((group) => going_and_waiting_said(going(group)))).toEqual(["2 commands, 1 waits for room", "1 submon, 3 commands, 2 wait for room"]);
});

test("a group says what is at work in it, a lead's submons and theirs too, and its trouble: who uses the most, then the newest that failed, and how many more", () => {
  const its = made(null, [command("a", ATLAS, null, { submon: FORM }), command("b", ATLAS, null)], [crew(ATLAS, alone(LEAD), alone(FORM, { lead: LEAD }), alone(CHANGE, { status: "failed", ended: NOW - HOUR }), alone(GONE, { status: "failed", ended: NOW, lead: LEAD }))]).mons[0];
  expect(going_said(going(its))).toBe("2 submons, 2 commands");
  expect(going_said(going(its.submons[0]))).toBe("1 submon, 1 command");
  expect([ATLAS, FORM, "a", "b", NOVA].map((id) => inside(its, id))).toEqual([true, true, true, true, false]);
  expect([LEAD, FORM, "a", "b"].map((id) => inside(its.submons[0], id))).toEqual([false, true, true, false]);
  const all = failed([its.submons[1].row, its.submons[0].submons[1].row], NOW);
  expect(trouble_said(all)).toBe("gone failed and 1 more");
  expect(trouble_said(all.slice(1))).toBe("change failed");
  expect(trouble_said(all.map((t) => ({ ...t, name: "again" })))).toBe("again failed and 1 more");
  expect(trouble_said([{ $: "most", of: "cpu", mon: ATLAS, id: "a" }, ...all])).toBe("Uses the most CPU and 2 more");
});
