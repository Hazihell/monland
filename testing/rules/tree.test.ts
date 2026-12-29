import { expect, test } from "bun:test";
import { uses } from "../../lib/figures.ts";
import { type Group, tree } from "../../lib/tree.ts";
import type { EndedRow, RunningRow, Shares, Uses } from "../../protocol/command.ts";
import { mon_id, submon_id } from "../ids.ts";

const [ATLAS, NOVA] = [mon_id("atlas"), mon_id("nova")];
const [CHANGE, LEAD, FORM, GONE] = [submon_id("change"), submon_id("lead"), submon_id("form"), submon_id("gone")];
const GB = 2 ** 30;

const use = (percent: number, gb: number): Uses => ({ cpu: percent / 100, memory: gb * GB });
const command = (id: string, mon: typeof ATLAS, its: Uses | null, more: Partial<RunningRow> = {}): RunningRow => ({ id, mon, name: id, device: "", since: 0, use: its, last: "", ...more });
const crew = (id: typeof ATLAS, ...submons: Array<{ id: typeof LEAD; lead: typeof LEAD | "" }>) => ({ id, submons });
const alone = (id: typeof LEAD) => ({ id, lead: "" as const });

const said = (its: Uses | null | undefined) => (its === null || its === undefined ? null : uses(its).join(" ").replace(/ CPU| GB/g, ""));
const shown = (row: RunningRow | EndedRow) => [row.id, "use" in row ? said(row.use) : "ended"];
const drawn = ({ id, uses: its, rest, submons, commands }: Group): unknown => ({ [id]: said(its), in: [...submons.map(drawn), ...commands.map(shown)], rest: said(rest) });

test("what is in a group adds up to it: its submons, its commands and the rest of its own; the mons, Monland and the others to the computer", () => {
  const shares: Shares = {
    ...use(78, 12.4),
    mons    : [{ mon: ATLAS, ...use(49, 6.5), submons: [{ submon: CHANGE, ...use(17, 2.1) }] }, { mon: NOVA, ...use(6, 1.5), submons: [] }],
    monland : use(4, 0.4), others: use(19, 4),
  };
  const got = tree(shares, [command("tests", ATLAS, use(15, 1.5), { submon: CHANGE }), command("check", ATLAS, use(28, 3.1))], [crew(ATLAS, alone(CHANGE)), crew(NOVA)]);
  expect(got.mons.map(drawn)).toEqual([
    { atlas: "49% 6.5", in: [{ change: "17% 2.1", in: [["tests", "15% 1.5"]], rest: "2% 0.6" }, ["check", "28% 3.1"]], rest: "4% 1.3" },
    { nova: "6% 1.5", in: [], rest: "6% 1.5" },
  ]);
  expect([got.monland, got.others].map(said)).toEqual(["4% 0.4", "19% 4.0"]);
});

test("figures that don't come out whole are rounded so that they still add up, at every depth", () => {
  const third = use(100 / 3, 1 / 3);
  const got = tree({ ...use(100, 1), mons: [{ mon: ATLAS, ...third, submons: [{ submon: CHANGE, ...use(100 / 6, 1 / 6) }] }, { mon: NOVA, ...third, submons: [] }], monland: third, others: use(0, 0) },
    [command("a", ATLAS, use(5.4, 0.04), { submon: CHANGE }), command("b", ATLAS, use(5.4, 0.04), { submon: CHANGE })], [crew(ATLAS, alone(CHANGE)), crew(NOVA)]);
  expect(got.mons.map(drawn)).toEqual([
    { atlas: "34% 0.4", in: [{ change: "17% 0.2", in: [["a", "6% 0.1"], ["b", "5% <0.1"]], rest: "6% 0.1" }], rest: "17% 0.2" },
    { nova: "33% 0.3", in: [], rest: "33% 0.3" },
  ]);
  expect(said(got.monland)).toBe("33% 0.3");
});

test("commands measured above who runs them are cut to it, and leave nothing of its own", () => {
  const got = tree({ ...use(50, 8), mons: [{ mon: NOVA, ...use(20, 2), submons: [] }], monland: use(1, 1), others: use(29, 5) }, [command("a", NOVA, use(30, 1)), command("b", NOVA, use(10, 3))], [crew(NOVA)]);
  expect(got.mons.map(drawn)).toEqual([{ nova: "20% 2.0", in: [["a", "15% 0.5"], ["b", "5% 1.5"]], rest: null }]);
});

test("a lead has its submons' and their commands' figures in its own", () => {
  const got = tree({ ...use(40, 4), mons: [{ mon: ATLAS, ...use(14, 2.2), submons: [{ submon: FORM, ...use(8, 1.1) }, { submon: LEAD, ...use(1, 0.6) }] }], monland: use(6, 0.8), others: use(20, 1) },
    [command("form-tests", ATLAS, use(6, 0.6), { submon: FORM })], [crew(ATLAS, { id: FORM, lead: LEAD }, alone(LEAD))]);
  expect(got.mons.map(drawn)).toEqual([
    { atlas: "14% 2.2", in: [{ lead: "9% 1.7", in: [{ form: "8% 1.1", in: [["form-tests", "6% 0.6"]], rest: "2% 0.5" }], rest: "1% 0.6" }], rest: "5% 0.5" },
  ]);
});

test("a command on another computer and one that ended count in no sum, and one whose submon is gone is its mon's", () => {
  const ended: EndedRow = { id: "over", mon: NOVA, name: "over", device: "", since: 0, at: 1, how: { $: "exit", code: 0 } };
  const rows = [command("far", NOVA, use(90, 9), { device: "laptop" }), command("off", NOVA, null, { device: "laptop", away: true }), command("left", NOVA, use(5, 1), { submon: GONE }), ended];
  const got = tree({ ...use(10, 3), mons: [{ mon: NOVA, ...use(6, 1.5), submons: [{ submon: GONE, ...use(2, 0.5) }] }], monland: use(0, 0), others: use(4, 1.5) }, rows, [crew(NOVA)]);
  expect(got.mons.map(drawn)).toEqual([{ nova: "6% 1.5", in: [["far", "90% 9.0"], ["off", null], ["left", "5% 1.0"], ["over", "ended"]], rest: "1% 0.5" }]);
});

test("where a computer can't tell who uses what, the groups are there without figures; one at rest has none either", () => {
  const rows = [command("import", NOVA, null)];
  expect(tree(null, rows, [crew(NOVA)])).toEqual({ mons: [{ id: NOVA, uses: null, rest: null, submons: [], commands: rows }], monland: null, others: null });
  const got = tree({ ...use(3, 1), mons: [], monland: use(1, 0.5), others: use(2, 0.5) }, [], [crew(ATLAS, alone(CHANGE))]);
  expect(got.mons.map(drawn)).toEqual([{ atlas: null, in: [{ change: null, in: [], rest: null }], rest: null }]);
});
