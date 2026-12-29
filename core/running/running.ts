import * as fs from "node:fs";
import { z } from "zod";
import { Commands, Lookout, SHOWN, stopped_by, type Use as Used } from "../commands/commands.ts";
import * as config from "../config/config.ts";
import { Disk } from "../disk/disk.ts";
import { body, posted, type Route } from "../http/http.ts";
import { command as program, PIDS } from "../service/service.ts";
import { Tools } from "../tools/tools.ts";
import type { Meter } from "../usage/usage.ts";
import { computer } from "../../lib/computer.ts";
import { delivery_text } from "../../lib/delivery.ts";
import { DATA_DIR } from "../../lib/env.ts";
import type { DeviceName, MonId, SubmonId } from "../../lib/ids.ts";
import { plain } from "../../lib/plain.ts";
import { VERSION } from "../../lib/version.ts";
import type { Use } from "../../protocol/addon.ts";
import type { Answer, Api } from "../../protocol/app.ts";
import { type At, type EndedRow, type Going, type Opened, type OutsideAsk, type OutsideRow, type OutsideSaid, type Passed, RAN, type Ran, type RunningRow } from "../../protocol/command.ts";

type Hooks = { tools: Tools; meter: Meter; submon: (id: SubmonId) => string | undefined; tell: (id: SubmonId, message: { key: string; text: string }) => void; recounted: () => void };

const NAME = 100;

const STARTS = 1000;

const COUNTED = 1000;

const ENDED = z.object({ device: z.string(), ran: Disk.json(RAN) });
const OUT = z.object({ device: z.string(), id: z.string(), do: z.enum(["stop", "mine"]) });
const START = z.object({ at: z.number(), build: z.string() });

let on: Hooks | null = null;
const figures = computer("/", DATA_DIR);
const KNOWN = new Map<DeviceName, RunningRow[]>();
const ON_THIS_COMPUTER = new Set<DeviceName>();
let counts = new Map<MonId, number>();

export namespace Running {

  export function boot(hooks: Hooks): void {
    on = hooks;
    const db = opened();
    db.run("create table if not exists ended_commands (id text primary key, mon text not null, at integer not null, device text not null, ran text not null)");
    db.run("create table if not exists starts (at integer not null, build text not null)");
    db.query("insert into starts (at, build) values (?, ?)").run(Date.now(), build());
    db.query("delete from starts where rowid <= (select max(rowid) from starts) - ?").run(STARTS);
    Commands.boot_within({ changed: ends_kept, ended: () => {} });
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

  function long({ asked, since }: { asked?: number; since: number }, at = Date.now()): boolean {
    return at - (asked ?? since) >= SHOWN;
  }

  export function limit(): void {
    const { command_days: days, command_gb: gb } = config.section("cleanup");
    Commands.limit({ days, gb });
    if (days > 0) {
      opened().query("delete from ended_commands where at < ?").run(Date.now() - days * 864e5);
    }
  }

  export function ended(ran: Ran, device: string): void {
    if (long(ran, ran.at)) {
      opened().query("insert or replace into ended_commands (id, mon, at, device, ran) values (?, ?, ?, ?, ?)").run(ran.id, ran.mon, ran.at, device, JSON.stringify(ran));
    }
  }

  export function drop(mon: MonId): void {
    opened().query("delete from ended_commands where mon = ?").run(mon);
  }

  export async function uses(): Promise<Use[] | null> {
    const [uses, rows] = await Promise.all([on?.meter.uses() ?? null, going()]);
    return uses?.map((use) => ({ ...use, commands: rows.filter((r) => r.device === "" && r.mon === use.mon && r.submon === use.submon).map((r) => ({ name: r.name, ...(r.use ?? { cpu: 0, memory: 0 }) })) })) ?? null;
  }

  export const ROUTES: Route[] = [
    { path: /^\/api\/computer$/, run: async () => Response.json(await figures() satisfies Api["/api/computer"]) },
    {
      path : /^\/api\/running$/,
      run  : async (req) => {
        const q = new URL(req.url).searchParams;
        const mon = q.get("mon");
        const mine = (row: { mon: string }) => mon === null || row.mon === mon;
        const [pc, shares, running, outside] = await Promise.all([figures(), mon === null ? on?.meter.shares() ?? null : null, going(), mon === null ? outsides() : []]);
        const ended = Disk.readable(opened().query("select device, ran from ended_commands where at >= ? order by at desc").all(Number(q.get("since") ?? 0)), (x) => shown(ENDED.parse(x))).filter((row) => mine(row) && !running.some((r) => r.id === row.id));
        return Response.json({ pc: shares === null ? pc : { ...pc, cpu: shares.cpu }, shares, running: running.filter(mine), outside, ended } satisfies Api["/api/running"]);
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
        const why = told(decodeURIComponent(id), what === "start" ? START_NOW : STOP);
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
      if (state.$ === "ended" && ran !== null) {
        ended(ran, "");
        if (c.submon !== undefined && state.how.$ === "stopped" && state.how.by === "owner" && state.said !== true) {
          on?.tell(c.submon, { key: "stopped " + c.id, text: delivery_text("job", Bun.hash(c.id).toString(36), "your command was " + stopped_by("owner") + ": " + c.command) });
        }
        Commands.told(c.id);
      }
    }
  }

  async function going(): Promise<RunningRow[]> {
    if (on === null) {
      return [];
    }
    const { tools } = on;
    const [own, ...theirs] = await Promise.all([within(), ...Tools.names(tools).map((device) => asked(tools, device))]);
    return [...own, ...theirs.flat()].filter((row) => long(row)).sort((a, b) => (a.asked ?? a.since) - (b.asked ?? b.since));
  }

  async function within(): Promise<RunningRow[]> {
    return Commands.going(await Commands.uses()).map((c) => row_of(c, ""));
  }

  async function asked(tools: Tools, device: DeviceName): Promise<RunningRow[]> {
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
    const still = away ? known : known.filter((row) => sent.some((c) => c.id === row.id));
    return [...still, ...sent.filter((c) => !still.some((row) => row.id === c.id)).map((c) => row_of({ ...c, ...NONE }, device))].map((row) => ({ ...row, use: null, ...(away ? { away } : {}) }));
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

  function row_of({ id, mon, submon, name, command, cwd, since, asked, stays, waits, port, cpu, memory, last }: Going, device: string): RunningRow {
    return { id, mon, submon, name: named(name, command), command, cwd, since, asked, stays, waits, port, use: { cpu, memory }, last, ...called(submon), device };
  }

  function shown({ device, ran: { id, mon, submon, name, command, cwd, since, asked, stays, waits, at, how } }: z.infer<typeof ENDED>): EndedRow {
    return { id, mon, submon, name: named(name, command), command, cwd, since, asked, stays, waits, at, how, ...called(submon), device };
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
    const row = (await going()).find((r) => r.id === id) ?? ended_row(id);
    if (row === null || on === null) {
      return null;
    }
    const device = Tools.names(on.tools).find((name) => name === row.device) ?? null;
    const own = Commands.part(id, at);
    const got: Opened | null = own !== null ? { part: own, programs: Commands.programs(id) } : await opened_on(on.tools, device === null ? Tools.names(on.tools) : [device], id, at);
    return { row, passed: passed(row.asked ?? row.since, "at" in row ? row.at : Date.now()), part: got?.part ?? null, programs: got?.programs ?? [] };
  }

  async function opened_on(tools: Tools, devices: DeviceName[], id: string, at: At): Promise<Opened | null> {
    const all = await Promise.all(devices.map((device) => Tools.look_at(tools, device, { id, ...at })));
    return all.find((got) => got?.opened?.part != null)?.opened ?? null;
  }

  function ended_row(id: string): EndedRow | null {
    const row = opened().query("select device, ran from ended_commands where id = ?").get(id);
    return row === null ? null : shown(Disk.row("ended_commands", ENDED, row));
  }

  function passed(from: number, to: number): Passed[] {
    const starts = z.array(START).parse(opened().query("select at, build from starts where at < ? order by at").all(to));
    return starts.flatMap(({ at, build }, i) => (at <= from ? [] : [{ at, updated: i > 0 && starts[i - 1].build !== build }]));
  }

  type Word = { own: (id: string) => void; theirs: (tools: Tools, device: DeviceName, id: string) => string | null };

  const STOP: Word = { own: (id) => Commands.stop(id, "owner"), theirs: Tools.stop };
  const START_NOW: Word = { own: Commands.start, theirs: Tools.start };

  function told(id: string, { own, theirs }: Word): string | null {
    if (on === null) {
      return "Monland is starting.";
    }
    if (Commands.list().some((c) => c.id === id)) {
      own(id);
      return null;
    }
    const { tools } = on;
    for (const device of Tools.names(tools)) {
      const runs = [...Tools.going(tools, device), ...(KNOWN.get(device) ?? [])].some((c) => c.id === id);
      if (runs) {
        return theirs(tools, device, id);
      }
    }
    return "It no longer runs.";
  }

}
