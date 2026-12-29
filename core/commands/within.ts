// starts with every shell command of a submon, so it loads no zod and no env.ts

import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { by_line, get, parse, str, text_of } from "../../lib/json.ts";
import { cgroup_make, cgroup_remove, COMMAND_MARK, end_all, group_pids, group_reading, marked, process_name, process_runs, type Group } from "../../lib/proc.ts";
import type { By, End, FromKeeper } from "../../protocol/command.ts";
import { copied, exit_of, logged, STOP } from "./keeper.ts";
import { metered, SHOWN } from "./meter.ts";

type Whose = { top: string; mon: string; submon: string };

type Call = { id: string; command: string; name?: string };

type Run = { cwd: string; since: number; group: () => Group | null; file?: string; waited?: () => boolean; spent?: () => bigint | undefined };

type Watched = { add: (chunk: string) => void; stop: (by: By) => void; stopping: (by: By) => void; ended: (how: End["how"], all?: string) => Promise<End> };

const WHOSE = "commands.json";
const CALLS = "calls";
// of a call's file: it has its result, its command runs
const ANSWERED = ".answered";
const RAN = ".ran";
const UNCLAIMED = 10e3;
const TOGETHER = 500;

const JOIN = "{ echo 0 > \"$0/cgroup.procs\"; } 2>/dev/null; exec \"$@\"";

export function folder_of(id: string): string {
  return /^[\w-]{1,64}$/.test(id) ? id : Bun.hash(id).toString(36);
}

export function stopped_by(by: By): string {
  return "stopped by " + (by === "owner" ? "the user" : "its mon");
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
  let halted: Promise<void> = Promise.resolve();
  const pids = () => {
    group ??= its.group();
    return group === null ? [] : group_pids(call.id, group);
  };

  const tell = (msg: FromKeeper) => conn?.write(JSON.stringify(msg) + "\n");
  const meter = metered(() => (group === null ? null : group_reading(call.id, group)), (memory) => tell({ $: "most", memory }));
  meter.start();

  const make = async (end: End | null, all = ""): Promise<void> => {
    pids();
    if (group === null) {
      return;
    }
    fs.mkdirSync(top, { recursive: true, mode: 0o700 });
    const made = fs.mkdtempSync(path.join(top, ".new-"));
    const record = { ...call, ...whose, cwd: its.cwd, device: "", since: its.since, unit: "", group: { keeper: process_name(process.pid), ...group } };
    fs.writeFileSync(path.join(made, "command.json"), JSON.stringify(record) + "\n", { mode: 0o600 });
    if (its.file === undefined) {
      out = logged(path.join(made, "out.log"));
      out.add(Buffer.from(early));
      early = "";
    } else {
      fs.symlinkSync(its.file, path.join(made, "out.log"));
    }
    if (end === null) {
      const server = door = net.createServer(heard);
      await new Promise<void>((ok) => server.listen(path.join(made, "sock"), ok));
    } else {
      save(made, end, all);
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
        tell({ $: "welcome", pid: group === null ? null : parseInt(group.root, 10) });
        meter.tell();
      } else if (sock === conn && get(msg, "$") === "most") {
        meter.seen(get(msg, "memory"));
      } else if (sock === conn && get(msg, "$") === "stop") {
        stop(get(msg, "by") === "mon" ? "mon" : "owner");
      }
    }));
  };

  const stop = (who: By): void => {
    by ??= who;
    halted = end_all(pids, STOP);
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
      clearTimeout(timer);
      const used = meter.end(at - its.since, Number(its.spent?.() ?? 0));
      await halted;
      const end: End = { since: its.since, at, used, how: by === null ? how : { $: "stopped", by }, ...(by === "owner" && its.waited?.() === true ? { said: true } : {}) };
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
      return end;
    },
  };
}

export async function run_within(job: string, cwd: string, shell: string, line: string): Promise<never> {
  const x = parse(fs.readFileSync(path.join(job, WHOSE), "utf8"));
  const whose: Whose = { top: text_of(get(x, "top")), mon: text_of(get(x, "mon")), submon: text_of(get(x, "submon")) };
  const { waited, ...call } = claimed(path.join(job, CALLS), line);
  const cgroup = cgroup_make("command-" + folder_of(call.id)) ?? undefined;
  const env: Record<string, string | undefined> = { ...process.env, PWD: cwd, OLDPWD: undefined, [COMMAND_MARK]: call.id };
  const argv = [shell, "-c", line];
  const since = Date.now();
  const proc = Bun.spawn(cgroup === undefined ? argv : ["/bin/sh", "-c", JOIN, cgroup, ...argv], { cwd, env, stdio: ["inherit", "inherit", "inherit"] });
  const root = process_name(proc.pid);
  const file = fs.readlinkSync("/proc/self/fd/1");
  const its = watched(whose, call, { cwd, since, group: () => ({ root, cgroup }), file, waited, spent: () => proc.resourceUsage()?.cpuTime.total });
  const stopped = Promise.withResolvers<null>();
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    process.on(signal, () => {
      its.stopping("mon");
      proc.kill(signal);
      stopped.resolve(null);
    });
  }
  await proc.exited;
  const exit = exit_of(proc);
  // a submon's stop signals all in its unit, the shell maybe before this
  if (exit.signal === "SIGTERM") {
    await Promise.race([stopped.promise, Bun.sleep(TOGETHER)]);
  }
  const { said } = await its.ended(exit);
  if (said === true) {
    fs.writeSync(1, (/(^|\n)$/.test(text_in(file).slice(-1)) ? "" : "\n") + "(" + stopped_by("owner") + ")\n");
  }
  process.exit(exit.code);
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
    began   : (call: Call, cwd: string, mark: string): Watched => watched(whose, call, { cwd, since: Date.now(), group: () => grouped(call.id, mark) }),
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
