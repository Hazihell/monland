import * as fs from "node:fs";
import { z } from "zod";
import { Commands, Lookout, SHOWN, stopped_by, type Use as Used } from "../commands/commands.ts";
import * as config from "../config/config.ts";
import { end_id, left_id } from "../devices/devices.ts";
import { Disk } from "../disk/disk.ts";
import { body, posted, type Route } from "../http/http.ts";
import { command as program, PIDS } from "../service/service.ts";
import { Tools } from "../tools/tools.ts";
import type { Meter } from "../usage/usage.ts";
import { computer } from "../../lib/computer.ts";
import { Ended } from "./ended.ts";
import { delivery_text } from "../../lib/delivery.ts";
import { DATA_DIR } from "../../lib/env.ts";
import type { DeviceName, MonId, SubmonId } from "../../lib/ids.ts";
import { plain } from "../../lib/plain.ts";
import { VERSION } from "../../lib/version.ts";
import { parse } from "../../lib/json.ts";
import type { Use } from "../../protocol/addon.ts";
import type { Answer, Api } from "../../protocol/app.ts";
import { type At, type By, type Command, type CommandPage, ENDED_ASK, type EndedRow, type Going, type Opened, type OutsideAsk, type OutsideRow, type OutsideSaid, type Passed, type Ran, type RunningRow } from "../../protocol/command.ts";

type Message = { key: string; text: string };

type Hooks = { tools: Tools; meter: Meter; submon: (id: SubmonId) => string | undefined; tell: (id: SubmonId, message: Message) => void; unstopped: (id: SubmonId, by: By, message: Message) => void; recounted: () => void };

type Listed = { row: RunningRow; command: string; cwd: string; most?: number };

const NAME = 100;

const STARTS = 1000;

const COUNTED = 1000;

const OUT = z.object({ device: z.string(), id: z.string(), do: z.enum(["stop", "mine"]) });
const START = z.object({ at: z.number(), build: z.string() });

let on: Hooks | null = null;
const figures = computer("/", DATA_DIR);
const KNOWN = new Map<DeviceName, Listed[]>();
const ON_THIS_COMPUTER = new Set<DeviceName>();
let counts = new Map<MonId, number>();

export namespace Running {

  export function boot(hooks: Hooks): void {
    on = hooks;
    const db = opened();
    Ended.boot();
    db.run("create table if not exists starts (at integer not null, build text not null)");
    db.query("insert into starts (at, build) values (?, ?)").run(Date.now(), build());
    db.query("delete from starts where rowid <= (select max(rowid) from starts) - ?").run(STARTS);
    Commands.boot_within({
      changed   : ends_kept,
      ended     : () => {},
      unstopped : (c, by, names) => {
        if (c.submon !== undefined) {
          on?.unstopped(c.submon, by, { key: "unstopped " + c.id, text: stopped_text(c, by, names) });
        }
      },
    });
    Lookout.boot();
    limit();
    setInterval(recount, COUNTED).unref();
  }

  export function count(mon: MonId): number {
    return counts.get(mon) ?? 0;
  }

  function recount(): void {
    const now = new Map<MonId, number>();
    for (const { mon } of known().filter((c) => long(c))) {
      now.set(mon, (now.get(mon) ?? 0) + 1);
    }
    const same = now.size === counts.size && [...now].every(([mon, n]) => counts.get(mon) === n);
    counts = now;
    same || on?.recounted();
  }

  function known(): Array<{ mon: MonId; since: number }> {
    const tools = on?.tools;
    const theirs = tools === undefined ? [] : Tools.names(tools).flatMap((device) => Tools.going(tools, device));
    return [...Commands.list().filter((c) => c.state.$ !== "ended"), ...theirs];
  }

  function left_running(): string[] {
    const tools = on?.tools;
    const rows = tools === undefined ? [] : Tools.names(tools).flatMap((device): Array<Pick<RunningRow, "id" | "left">> => (Tools.links(tools, device) ? Tools.going(tools, device) : (KNOWN.get(device) ?? []).map((x) => x.row)));
    return rows.filter((c) => c.left === true).map((c) => c.id);
  }

  function long({ asked, since }: { asked?: number; since: number }, at = Date.now()): boolean {
    return at - (asked ?? since) >= SHOWN;
  }

  export function limit(): void {
    const { command_days: days, command_gb: gb } = config.section("cleanup");
    Commands.limit({ days, gb });
    Ended.limit(days);
  }

  export function ended(ran: Ran, device: string): void {
    if (long(ran, ran.at)) {
      Ended.add(ran, device);
    }
  }

  export const { drop, runs } = Ended;

  export async function uses(): Promise<Use[] | null> {
    const [uses, rows] = await Promise.all([on?.meter.uses() ?? null, going()]);
    return uses?.map((use) => ({ ...use, commands: rows.map((x) => x.row).filter((r) => r.device === "" && r.mon === use.mon && r.submon === use.submon).map((r) => ({ name: r.name, ...(r.use ?? { cpu: 0, memory: 0 }) })) })) ?? null;
  }

  export const ROUTES: Route[] = [
    { path: /^\/api\/computer$/, run: async () => Response.json(await figures() satisfies Api["/api/computer"]) },
    {
      path : /^\/api\/running$/,
      run  : async (req) => {
        const q = new URL(req.url).searchParams;
        const mon = q.get("mon");
        const mine = (row: { mon: string }) => mon === null || row.mon === mon;
        const [pc, shares, running, outside] = await Promise.all([figures(), on?.meter.shares() ?? null, going(), mon === null ? outsides() : []]);
        const { cut, cuts } = Ended.cut(mon, left_running());
        const counts = Ended.counts(Number(q.get("since") ?? 0), mon, left_running()).map((count) => ({ ...count, ...called(count.submon) }));
        return Response.json({ pc: shares === null ? pc : { ...pc, cpu: shares.cpu }, shares, running: running.map((x) => x.row).filter(mine), outside, counts, cut: cut.map(shown), cuts } satisfies Api["/api/running"]);
      },
    },
    {
      path : /^\/api\/ended$/,
      run  : (req) => {
        const ask = ENDED_ASK.safeParse(parse(new URL(req.url).searchParams.get("ask") ?? ""));
        if (!ask.success) {
          return new Response("no such ask", { status: 400 });
        }
        const { rows, more } = Ended.rows(ask.data, left_running());
        return Response.json({ rows: rows.map(shown), more, days: config.section("cleanup").command_days } satisfies Api["/api/ended"]);
      },
    },
    {
      path : /^\/api\/running\/[^/]+$/,
      run  : async (req, p) => {
        const id = decodeURIComponent(p.split("/")[3]);
        const q = new URL(req.url).searchParams;
        const [from, before] = ["from", "before"].map((name) => (q.has(name) ? Number(q.get(name)) : undefined));
        const page = await opened_page(id, { from, before });
        return page === null ? new Response("no such command", { status: 404 }) : Response.json(page satisfies Api["/api/running/:id"]);
      },
    },
    {
      path : /^\/api\/running\/[^/]+\/(stop|start)$/,
      run  : (req, p) => {
        if (req.method !== "POST") {
          return new Response("a stop or a start is a POST", { status: 405 });
        }
        const [, , , id, what] = p.split("/");
        const why = what === "start" ? start(decodeURIComponent(id)) : stop(decodeURIComponent(id), "owner");
        return Response.json((why === null ? {} : { error: why }) satisfies Answer, { status: why === null ? 200 : 409 });
      },
    },
    posted(/^\/api\/outside$/, body(OUT), async ({ device, id, do: $ }) => {
      const why = await done_outside(device, { $, id });
      return Response.json((why === null ? {} : { error: why }) satisfies Answer, { status: why === null ? 200 : 409 });
    }, () => new Response("a POST", { status: 405 })),
  ];

  function opened() {
    return Disk.open();
  }

  function build(): string {
    return VERSION + " " + fs.statSync(program().at(-1) ?? "").mtimeMs;
  }

  function ends_kept(): void {
    for (const { state, ...c } of Commands.list()) {
      const ran = Commands.ran({ ...c, state });
      const holds = Commands.holds(c.id);
      if (c.submon !== undefined && holds !== null) {
        on?.tell(c.submon, { key: "holds " + c.id, text: delivery_text("job", Bun.hash(c.id).toString(36), "your command is " + holds + "\nThe command: " + c.command) });
        Commands.holds_told(c.id);
      }
      if (ran !== null && state.$ === "ended") {
        ended(ran, "");
        if (c.submon !== undefined && state.how.$ === "stopped" && state.how.by === "owner" && state.said !== true) {
          on?.tell(c.submon, { key: told_keys(c.id)[0], text: stopped_text(c, "owner") });
        }
        Commands.told(c.id);
      }
    }
  }

  function stopped_text({ id, command }: Pick<Command, "id" | "command">, by: By, unstopped?: string[]): string {
    return delivery_text("job", Bun.hash(id).toString(36), "this command was " + stopped_by(by, unstopped) + ": " + command);
  }

  async function going(): Promise<Listed[]> {
    if (on === null) {
      return [];
    }
    const { tools } = on;
    const [own, ...theirs] = await Promise.all([within(), ...Tools.names(tools).map((device) => asked(tools, device))]);
    return [...own, ...theirs.flat()].filter((x) => long(x.row)).sort((a, b) => (a.row.asked ?? a.row.since) - (b.row.asked ?? b.row.since));
  }

  async function within(): Promise<Listed[]> {
    return Commands.going(await Commands.uses()).map((c) => row_of(c, ""));
  }

  async function asked(tools: Tools, device: DeviceName): Promise<Listed[]> {
    const got = await Tools.look_at(tools, device, null);
    if (got !== null) {
      got.pids === PIDS ? ON_THIS_COMPUTER.add(device) : ON_THIS_COMPUTER.delete(device);
      const rows = got.running.map((c) => row_of(c, here(device, got.pids)));
      KNOWN.set(device, rows);
      return rows;
    }
    const sent = Tools.going(tools, device);
    const known = KNOWN.get(device) ?? [];
    const away = !Tools.links(tools, device);
    const still = away ? known : known.filter((x) => sent.some((c) => c.id === x.row.id));
    return [...still, ...sent.filter((c) => !still.some((x) => x.row.id === c.id)).map((c) => row_of({ ...c, ...NONE }, device))].map((x) => ({ ...x, row: { ...x.row, use: null, ...(away ? { away, device } : {}) } }));
  }

  async function outsides(): Promise<OutsideRow[]> {
    const names = on === null ? [] : Tools.names(on.tools).filter((name) => !ON_THIS_COMPUTER.has(name));
    const all = await Promise.all(["", ...names].map(async (device) => (await outside_on(device, { $: "list" }))?.rows.map((row) => ({ ...row, device })) ?? []));
    return all.flat();
  }

  async function outside_on(device: string, ask: OutsideAsk): Promise<OutsideSaid | null> {
    if (device === "") {
      return await Lookout.answer(ask);
    }
    const name = on === null ? undefined : Tools.names(on.tools).find((x) => x === device);
    const got = on === null || name === undefined ? null : await Tools.look_at(on.tools, name, null, ask);
    return got === null || got.pids === PIDS ? null : got.outside ?? null;
  }

  async function done_outside(device: string, ask: OutsideAsk): Promise<string | null> {
    const got = await outside_on(device, ask);
    return got === null ? "The device " + device + " doesn't answer, so nothing was done." : got.why;
  }

  const NONE: Omit<Used, "id"> = { cpu: 0, memory: 0, last: "" };

  function here(device: string, pids: string): string {
    return pids === PIDS ? "" : device;
  }

  function row_of({ id, mon, submon, name, command, cwd, since, asked, stays, waits, left, unstopped, port, cpu, memory, most, last }: Going, device: string): Listed {
    return { row: { id, mon, submon, name: named(name, command), since, asked, stays, waits, left, unstopped, port, use: waits === true || memory === 0 ? null : { cpu, memory }, last, ...called(submon), device }, command, cwd, most };
  }

  function shown({ device, ran: { id, mon, submon, name, command, since, asked, stays, waits, at, how } }: { device: string; ran: Ran }): EndedRow {
    return { id, mon, submon, name: named(name, command), since, asked, stays, waits, at, how, ...called(submon), device };
  }

  function called(submon: SubmonId | undefined): { submon_name?: string } {
    const name = submon === undefined ? undefined : on?.submon(submon);
    return name === undefined ? {} : { submon_name: name };
  }

  function named(name: string | undefined, command: string): string {
    const start = (name ?? "").trim() || plain(command).split("\n").find((line) => line.trim() !== "")?.trim() || "A command";
    return start.length > NAME ? start.slice(0, NAME - 1) + "…" : start;
  }

  async function opened_page(id: string, at: At): Promise<Api["/api/running/:id"] | null> {
    const listed = (await going()).find((x) => x.row.id === id) ?? over(id);
    if (listed === null || on === null) {
      return null;
    }
    const { row, ...its } = listed;
    const device = Tools.names(on.tools).find((name) => name === row.device) ?? null;
    const own = Commands.part(id, at);
    const got: Opened | null = own !== null ? { part: own, programs: Commands.programs(id) } : await opened_on(on.tools, device === null ? Tools.names(on.tools) : [device], id, at);
    return { row, ...its, passed: passed(row.asked ?? row.since, "at" in row ? row.at : Date.now()), part: got?.part ?? null, programs: got?.programs ?? [] };
  }

  async function opened_on(tools: Tools, devices: DeviceName[], id: string, at: At): Promise<Opened | null> {
    const all = await Promise.all(devices.map((device) => Tools.look_at(tools, device, { id, ...at })));
    return all.find((got) => got?.opened?.part != null)?.opened ?? null;
  }

  function over(id: string): Pick<CommandPage, "command" | "cwd" | "most" | "average"> & { row: EndedRow } | null {
    const got = Ended.row(id);
    if (got === null) {
      return null;
    }
    const { command, cwd, used } = got.ran;
    return { row: shown(got), command, cwd, most: used?.memory, average: used?.cpu };
  }

  function passed(from: number, to: number): Passed[] {
    const starts = z.array(START).parse(opened().query("select at, build from starts where at < ? order by at").all(to));
    return starts.flatMap(({ at, build }, i) => (at <= from ? [] : [{ at, updated: i > 0 && starts[i - 1].build !== build }]));
  }

  export const told_keys = (id: string): string[] => ["stopped " + id, end_id(id), left_id(id)];

  export function stoppable(submon: SubmonId): string[] {
    if (on === null) {
      return [];
    }
    const { tools } = on;
    const own = Commands.list().filter((c) => c.state.$ !== "ended");
    const theirs = Tools.names(tools).filter((device) => Tools.links(tools, device)).flatMap((device) => Tools.going(tools, device));
    return [...own, ...theirs].filter((c) => c.submon === submon).map((c) => c.id);
  }

  export function stop(id: string, by: By): string | null {
    return tell(id, () => Commands.stop(id, by), (tools, device) => Tools.stop(tools, device, id, by));
  }

  function start(id: string): string | null {
    return tell(id, () => Commands.start(id), (tools, device) => Tools.start(tools, device, id));
  }

  function tell(id: string, own: () => void, theirs: (tools: Tools, device: DeviceName) => string | null): string | null {
    if (on === null) {
      return "Monland is starting.";
    }
    if (Commands.list().some((c) => c.id === id)) {
      own();
      return null;
    }
    const { tools } = on;
    for (const device of Tools.names(tools)) {
      const runs = [...Tools.going(tools, device), ...(KNOWN.get(device) ?? []).map((x) => x.row)].some((c) => c.id === id);
      if (runs) {
        return theirs(tools, device);
      }
    }
    return "It no longer runs.";
  }

}
