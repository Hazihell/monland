// starts with every shell command of a submon, so it loads no zod and no env.ts

import * as fs from "node:fs";
import type * as net from "node:net";
import * as path from "node:path";
import { by_line, get, parse, str, text_of } from "../../lib/json.ts";
import { cgroup_make, cgroup_remove, COMMAND_MARK, end_all, going_down, group_pids, group_reading, marked, process_name, process_runs, words_of, type Group } from "../../lib/proc.ts";
import type { By, End, FromKeeper, When } from "../../protocol/command.ts";
import { copied, exit_of, in_cgroup, logged, mark_began, mark_holds, STOP } from "./keeper.ts";
import { Last } from "./last.ts";
import { metered, SHOWN } from "./meter.ts";
import type { Room, Turn } from "./room.ts";

type Whose = { top: string; mon: string; submon: string; who?: string };

export type Choice = { when?: When | "look"; needs?: number; command: string };

type Call = { id: string; command: string; name?: string };

type Run = { cwd: string; since: number; group: () => Group | null; file?: string; waited?: () => boolean; spent?: () => bigint | undefined; choice?: Choice };

type Watched = { add: (chunk: string) => void; begin: () => void; holds: (text: string) => void; line: (turn: Turn) => Promise<boolean>; stop: (by: By) => void; stopping: (by: By) => void; ended: (how: End["how"], all?: string) => Promise<End> };

const WHOSE = "commands.json";
const CALLS = "calls";
// of a call's file: it has its result, its command runs
const ANSWERED = ".answered";
const RAN = ".ran";
const SAID = /^\s*MONLAND_ROOM=(now|room|alone|look)(?:,(\d+(?:\.\d+)?))?\s*(?:(?:;|&&)\s*|\s|$)/;
const NOT_STARTED = 75;
const AGAIN = "Do something else first, or run it again with your choice at its very start: MONLAND_ROOM=now, MONLAND_ROOM=room (it waits till the memory it needs is free) or MONLAND_ROOM=alone (it waits for that, and till nothing else from the line runs). One that waits may take long: run it in the background, and its end wakes you.";
const UNCLAIMED = 10e3;
const TOGETHER = 500;

const HELD = "read -r _ <&3 || exit 1; exec 3<&-; ";

export function folder_of(id: string): string {
  return /^[\w-]{1,64}$/.test(id) ? id : Bun.hash(id).toString(36);
}

export function stopped_by(by: By, unstopped: string[] = [], took = ""): string {
  const left = unstopped.filter(process_runs).map((name) => parseInt(name, 10)).map((pid) => path.basename(words_of(pid).at(0) ?? "a program") + " (pid " + pid + ")");
  return "stopped by " + (by === "owner" ? "the user" : "its mon") + took + (left.length === 0 ? "" : ", but not all of it: " + left.join(", ") + " couldn't be ended and still runs");
}

function watched({ top, ...whose }: Whose, call: Call, its: Run): Watched {
  const dir = path.join(top, folder_of(call.id));
  let group: Group | null = null;
  let door: net.Server | null = null;
  let conn: net.Socket | null = null;
  let out: ReturnType<typeof logged> | null = null;
  let early = "";
  let added = 0;
  let by: By | null = null;
  let halted: Promise<string[]> = Promise.resolve([]);
  const data = path.dirname(top);
  const key = Last.key_of(its.cwd, its.choice?.command ?? call.command);
  let turn: Turn | null = null;
  let began: number | null = null;
  const begin = () => {
    began = Date.now();
    if (turn !== null && fs.existsSync(dir)) {
      mark_began(dir);
    }
    meter.start();
    welcome();
  };
  const pids = () => {
    group ??= its.group();
    return group === null ? [] : group_pids(call.id, group);
  };

  const tell = (msg: FromKeeper) => conn?.write(JSON.stringify(msg) + "\n");
  const meter = metered(() => (group === null ? null : group_reading(call.id, group)), (memory) => tell({ $: "most", memory }));

  const make = async (end: End | null, all = ""): Promise<void> => {
    pids();
    if (group === null) {
      return;
    }
    fs.mkdirSync(top, { recursive: true, mode: 0o700 });
    const made = fs.mkdtempSync(path.join(top, ".new-"));
    const record = { ...call, ...whose, cwd: its.cwd, device: "", since: its.since, unit: "", when: its.choice?.when, needs: its.choice?.needs, group: { keeper: process_name(process.pid), ...group } };
    fs.writeFileSync(path.join(made, "command.json"), JSON.stringify(record) + "\n", { mode: 0o600 });
    if (its.file === undefined) {
      out = logged(path.join(made, "out.log"));
      out.add(Buffer.from(early));
      early = "";
    } else {
      fs.symlinkSync(its.file, path.join(made, "out.log"));
    }
    if (end === null) {
      const server = door = (await import("node:net")).createServer(heard);
      await new Promise<void>((ok) => server.listen(path.join(made, "sock"), ok));
    } else {
      save(made, end, all);
    }
    if (turn !== null && began !== null) {
      mark_began(made);
    }
    fs.renameSync(made, dir);
  };

  const heard = (sock: net.Socket): void => {
    sock.setEncoding("utf8");
    sock.on("error", () => {});
    sock.on("data", by_line((line) => {
      const msg = parse(line);
      if (get(msg, "$") === "hello") {
        conn?.destroy();
        conn = sock;
        welcome();
        meter.tell();
      } else if (sock === conn && get(msg, "$") === "start") {
        turn?.start();
      } else if (sock === conn && get(msg, "$") === "most") {
        meter.seen(get(msg, "memory"));
      } else if (sock === conn && get(msg, "$") === "stop") {
        stop(get(msg, "by") === "mon" ? "mon" : "owner");
      }
    }));
  };

  const welcome = () => tell({ $: "welcome", pid: group === null ? null : parseInt(group.root, 10), waits: began === null, since: began ?? undefined });

  const stop = (who: By): void => {
    by ??= who;
    pids();
    halted = end_all(pids, STOP, group?.cgroup);
  };

  const save = (at: string, end: End, all: string): void => {
    let unsaved = out?.whole() === false;
    if (all.length > added) {
      const again = logged(path.join(at, "out.new"));
      again.add(Buffer.from(all));
      unsaved = !again.whole();
      fs.renameSync(path.join(at, "out.new"), path.join(at, "out.log"));
    }
    if (its.file !== undefined) {
      try {
        copied(its.file, path.join(at, "out.new"));
        fs.renameSync(path.join(at, "out.new"), path.join(at, "out.log"));
      } catch {
        unsaved = true;
      }
    }
    fs.writeFileSync(path.join(at, "end.new"), JSON.stringify({ ...end, unsaved }) + "\n", { mode: 0o600 });
    fs.renameSync(path.join(at, "end.new"), path.join(at, "end.json"));
  };

  let making: Promise<void> | null = null;
  const timer = setTimeout(() => {
    // (not told: what is printed here is the command's output)
    making = make(null).catch(() => {});
  }, Math.max(0, its.since + SHOWN - Date.now()));

  return {
    begin,
    holds    : (text) => {
      mark_holds(dir, text);
      welcome();
    },
    line     : (its_turn) => {
      turn = its_turn;
      return turn.come.then((come) => come && by === null);
    },
    add      : (chunk) => {
      added += chunk.length;
      out === null ? early += chunk : out.add(Buffer.from(chunk));
    },
    stop,
    stopping : (who) => {
      by ??= who;
    },
    ended    : async (how, all = "") => {
      const at = Date.now();
      const since = began ?? its.since;
      const quick = at - since < SHOWN;
      clearTimeout(timer);
      const used = began === null ? undefined : meter.end(at - since, Number(its.spent?.() ?? 0));
      turn?.over();
      const unstopped = await halted;
      const end: End = { since, at, used, ...(began === null ? { unstarted: true } : {}), how: by === null ? how : { $: "stopped", by }, ...(unstopped.length === 0 ? {} : { unstopped }), ...(by === "owner" && its.waited?.() === true ? { said: true } : {}) };
      try {
        await making;
        if (making !== null && door !== null) {
          save(dir, end, all);
        } else if (pids().length > 0) {
          await make(end, all);
        }
      } catch {}
      door?.close();
      fs.rmSync(path.join(dir, "sock"), { force: true });
      conn?.destroy();
      if (group?.cgroup !== undefined) {
        cgroup_remove(group.cgroup);
      }
      if (began !== null) {
        quick || !fs.existsSync(dir) ? Last.forget(data, key) : Last.ended(data, key, dir);
      }
      return end;
    },
  };
}

export async function run_within(job: string, cwd: string, shell: string, line: string): Promise<never> {
  const x = parse(fs.readFileSync(path.join(job, WHOSE), "utf8"));
  const whose: Whose = { top: text_of(get(x, "top")), mon: text_of(get(x, "mon")), submon: text_of(get(x, "submon")), who: str(get(x, "who")) };
  const { waited, ...call } = claimed(path.join(job, CALLS), line);
  const choice = chosen(call.command);
  const { when } = choice;
  const [data, key] = [path.dirname(whose.top), Last.key_of(cwd, choice.command)];
  if (when === "look") {
    fs.writeSync(1, await (await room()).seen(data, key, whose) + "\n");
    process.exit(0);
  }
  const last = when === undefined ? Last.of(data, key) : null;
  const no = Last.heavy(last) ? await (await room()).refused(data, key, last, { ...whose, id: call.id }, AGAIN) : null;
  if (no !== null) {
    fs.writeSync(1, no + "\n");
    process.exit(NOT_STARTED);
  }
  if (when !== undefined) {
    Last.chose(data, key, whose);
  }
  const waits = when === "room" || when === "alone";
  const cgroup = cgroup_make("command-" + folder_of(call.id)) ?? undefined;
  const env: Record<string, string | undefined> = { ...process.env, PWD: cwd, OLDPWD: undefined, [COMMAND_MARK]: call.id };
  const argv = [shell, "-c", when === undefined ? line : line.replace(call.command.slice(0, call.command.length - choice.command.length).trim(), "")];
  const since = Date.now();
  const proc = Bun.spawn(in_cgroup(cgroup ?? null, argv, waits ? HELD : ""), { cwd, env, stdio: ["inherit", "inherit", "inherit", ...(waits ? ["pipe" as const] : [])] });
  const root = process_name(proc.pid);
  const file = fs.readlinkSync("/proc/self/fd/1");
  const its = watched(whose, call, { cwd, since, group: () => ({ root, cgroup }), file, waited, spent: () => proc.resourceUsage()?.cpuTime.total, choice });
  const stopped = Promise.withResolvers<null>();
  let how: End["how"] | null = null;
  process.on("SIGINT", () => its.stop("mon"));
  for (const signal of ["SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      if (going_down()) {
        how = { $: "cut", restart: true };
      } else {
        its.stopping("mon");
      }
      proc.kill(signal);
      stopped.resolve(null);
    });
  }
  if (waits) {
    const say = () => fs.writeSync(1, "(waits for " + (when === "room" ? "room" : "its turn alone") + ")\n");
    void its.line((await room()).join(data, key, { id: call.id, mon: whose.mon, submon: whose.submon, when, needs: choice.needs }, { waits: say, holds: its.holds })).then((come) => {
      const held = proc.stdio[3];
      if (come && typeof held === "number") {
        try {
          fs.writeSync(held, "\n");
          its.begin();
        } catch {
          // stopped at that very moment
        }
      }
    });
  } else {
    its.begin();
  }
  await proc.exited;
  const exit = exit_of(proc);
  // a submon's stop signals all in its unit, the shell maybe before this
  if (exit.signal === "SIGTERM") {
    await Promise.race([stopped.promise, Bun.sleep(TOGETHER)]);
  }
  const { said, unstopped } = await its.ended(how ?? exit);
  if (said === true) {
    fs.writeSync(1, (/(^|\n)$/.test(text_in(file).slice(-1)) ? "" : "\n") + "(" + stopped_by("owner", unstopped) + ")\n");
  }
  process.exit(exit.code);
}

async function room(): Promise<typeof Room> {
  return (await import("./room.ts")).Room;
}

// a submon's own shell takes no fields, so the command's text starts with it
function chosen(command: string): Choice {
  const said = SAID.exec(command);
  if (said === null) {
    return { command };
  }
  const [all, when, gb] = said;
  return { when: when as When | "look", command: command.slice(all.length), ...(gb === undefined ? {} : { needs: Number(gb) * 2 ** 30 }) };
}

// waited: its submon waits for its result still
function claimed(calls: string, line: string): Call & { waited: () => boolean } {
  const bare = (text: string) => text.replace(/<\s*\/dev\/null|[\s'"\\]/g, "");
  const whole = bare(line);
  const asked = fs.readdirSync(calls).filter((name) => !name.endsWith(RAN)).map((name) => {
    const x = parse(text_in(path.join(calls, name)));
    return { at: name, id: path.basename(name, ANSWERED), command: text_of(get(x, "command")), name: str(get(x, "name")) };
  });
  const fit = asked.filter(({ command }) => command !== "" && whole.includes(bare(command))).sort((a, b) => b.command.length - a.command.length);
  // (a hook of the user's may have changed the command)
  const its = fit.at(0) ?? (asked.length === 1 ? asked[0] : undefined);
  if (its === undefined) {
    return { id: crypto.randomUUID(), command: line, waited: () => false };
  }
  const { at, ...call } = its;
  const ran = path.join(calls, call.id + RAN);
  try {
    fs.renameSync(path.join(calls, at), ran);
  } catch {
    return claimed(calls, line);
  }
  return { ...call, waited: () => !at.endsWith(ANSWERED) && fs.existsSync(ran) };
}

export type Within = ReturnType<typeof within>;

export function within(job: string, whose: Whose) {
  const calls = path.join(job, CALLS);
  fs.rmSync(calls, { recursive: true, force: true });
  fs.mkdirSync(calls, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(job, WHOSE), JSON.stringify(whose) + "\n", { mode: 0o600 });
  const file = (id: string) => path.join(calls, folder_of(id));
  return {
    // null: here a command's processes and its output can't be found.
    // (/proc has the holder's own program after an update replaced it)
    through : process.platform !== "linux" ? null : ["/proc/" + process.pid + "/exe", ...(path.basename(process.execPath).startsWith("bun") ? [path.resolve(process.argv[1])] : []), "within", job],
    asked   : ({ id, ...call }: Call) => {
      fs.writeFileSync(file(id), JSON.stringify(call), { mode: 0o600 });
    },
    // one in the background has its result before its shell starts
    answered: (id: string) => {
      const at = file(id);
      try {
        fs.renameSync(at, at + ANSWERED);
        setTimeout(() => fs.rmSync(at + ANSWERED, { force: true }), UNCLAIMED).unref();
      } catch {
        fs.rmSync(at + RAN, { force: true });
      }
    },
    over    : (id: string) => ["", RAN].forEach((end) => fs.rmSync(file(id) + end, { force: true })),
    // mark: the variable its provider names the call by in the environment of all it runs
    began   : (call: Call, cwd: string, mark: string): Watched => {
      const its = watched(whose, call, { cwd, since: Date.now(), group: () => grouped(call.id, mark) });
      its.begin();
      return its;
    },
  };
}

function grouped(id: string, mark: string): Group | null {
  const all = marked(id, mark);
  if (all.length === 0) {
    return null;
  }
  const group = { root: process_name(Math.min(...all)), mark };
  const cgroup = cgroup_make("command-" + folder_of(id));
  if (cgroup === null) {
    return group;
  }
  try {
    for (let moved = new Set<number>(), more = all; more.length > 0; more = marked(id, mark).filter((pid) => !moved.has(pid))) {
      more.forEach((pid) => {
        moved.add(pid);
        try {
          fs.writeFileSync(path.join(cgroup, "cgroup.procs"), String(pid));
        } catch (err) {
          if (process_runs(process_name(pid))) {
            throw err;
          }
        }
      });
    }
  } catch {
    cgroup_remove(cgroup);
    return group;
  }
  return { ...group, cgroup };
}

function text_in(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}
