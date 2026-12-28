// A command that a submon's own provider starts, in the submon's holder. The
// provider waits for it and reads its output itself. It gets a folder, and so
// is seen, once it ran SHOWN ms or left something running. run_within starts
// with every such command, so this loads no zod and no env.ts.

import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { by_line, get, parse, str, text_of } from "../../lib/json.ts";
import { cgroup_make, cgroup_remove, COMMAND_MARK, end_all, group_pids, process_name, tree, words_of, type Group } from "../../lib/proc.ts";
import type { By, End, FromKeeper } from "../../protocol/command.ts";
import { copied, exit_of, logged, STOP } from "./keeper.ts";

// top: the folder theirs are made in
type Whose = { top: string; mon: string; submon: string };

type Call = { id: string; command: string; name?: string };

// a command as it runs: file: where its output goes, unless it's added
type Run = { cwd: string; since: number; group: () => Group | null; file?: string };

type Watched = { add: (chunk: string) => void; stop: (by: By) => void; stopping: (by: By) => void; ended: (how: End["how"], all?: string) => Promise<End> };

const SHOWN = 2000;

const WHOSE = "commands.json";
const CALLS = "calls";

// its shell keeps the process id its starter knows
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
        sock.write(JSON.stringify({ $: "welcome", pid: group === null ? null : parseInt(group.root, 10) } satisfies FromKeeper) + "\n");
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

  // one that can't be kept runs all the same, unseen: what is printed here is
  // the command's output
  let making: Promise<void> | null = null;
  const timer = setTimeout(() => {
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
    // all: its whole output, of which add may have missed the start
    ended    : async (how, all = "") => {
      const at = Date.now();
      clearTimeout(timer);
      await halted;
      const end: End = { since: its.since, at, how: by === null ? how : { $: "stopped", by } };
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

// a command of a shell its provider starts itself. A run's holder makes the
// program that does (through), and says of which call each command is (asked)
export async function run_within(job: string, cwd: string, shell: string, line: string): Promise<never> {
  const x = parse(fs.readFileSync(path.join(job, WHOSE), "utf8"));
  const whose: Whose = { top: text_of(get(x, "top")), mon: text_of(get(x, "mon")), submon: text_of(get(x, "submon")) };
  const call = claimed(path.join(job, CALLS), line);
  const cgroup = cgroup_make("command-" + folder_of(call.id)) ?? undefined;
  const env: Record<string, string | undefined> = { ...process.env, PWD: cwd, OLDPWD: undefined, [COMMAND_MARK]: call.id };
  const argv = [shell, "-c", line];
  const since = Date.now();
  const proc = Bun.spawn(cgroup === undefined ? argv : ["/bin/sh", "-c", JOIN, cgroup, ...argv], { cwd, env, stdio: ["inherit", "inherit", "inherit"] });
  const root = process_name(proc.pid);
  const file = fs.readlinkSync("/proc/self/fd/1");
  const its = watched(whose, call, { cwd, since, group: () => ({ root, cgroup }), file });
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    process.on(signal, () => {
      its.stopping("mon");
      proc.kill(signal);
    });
  }
  await proc.exited;
  const exit = exit_of(proc);
  const { how } = await its.ended(exit);
  if (how.$ === "stopped" && how.by === "owner") {
    fs.writeSync(1, (/(^|\n)$/.test(text_in(file).slice(-1)) ? "" : "\n") + "(" + stopped_by(how.by) + ")\n");
  }
  process.exit(exit.code);
}

// the call a line of shell runs the command of, quoted or not, taken so no
// other has it; the line itself where none is found
function claimed(calls: string, line: string): Call {
  const bare = (text: string) => text.replace(/<\s*\/dev\/null|[\s'"\\]/g, "");
  const whole = bare(line);
  const asked = fs.readdirSync(calls).map((id): Call => {
    const x = parse(text_in(path.join(calls, id)));
    return { id, command: text_of(get(x, "command")), name: str(get(x, "name")) };
  }).filter((call) => call.command !== "" && whole.includes(bare(call.command)));
  for (const call of asked.sort((a, b) => b.command.length - a.command.length)) {
    try {
      fs.rmSync(path.join(calls, call.id));
      return call;
    } catch {}
  }
  return { id: crypto.randomUUID(), command: line };
}

export type Within = ReturnType<typeof within>;

// the commands of the run in the folder job, for its driver. through: its
// provider starts each with a program, given the folder it's for, a shell and
// the line that shell runs, once asked told of which call; over: those calls
// have their results. began: its provider, the process under, starts it itself
export function within(job: string, whose: Whose) {
  const calls = path.join(job, CALLS);
  fs.rmSync(calls, { recursive: true, force: true });
  fs.mkdirSync(calls, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(job, WHOSE), JSON.stringify(whose) + "\n", { mode: 0o600 });
  const file = (id: string) => path.join(calls, folder_of(id));
  const taken = new Set<number>();
  return {
    // (/proc has the holder's own program after an update replaced it)
    through : ["/proc/" + process.pid + "/exe", ...(path.basename(process.execPath).startsWith("bun") ? [path.resolve(process.argv[1])] : []), "within", job],
    asked   : ({ id, ...call }: Call) => {
      fs.writeFileSync(file(id), JSON.stringify(call), { mode: 0o600 });
    },
    over    : (ids: string[]) => ids.forEach((id) => fs.rmSync(file(id), { force: true })),
    began   : (call: Call, cwd: string, under: number): Watched => watched(whose, call, { cwd, since: Date.now(), group: () => grouped(call, under, taken) }),
  };
}

function grouped(call: Call, under: number, taken: Set<number>): Group | null {
  const bare = (text: string) => text.replace(/[\s'"\\]/g, "");
  const ends = ["-c", "-lc"].map((shell) => shell + bare(call.command));
  const root = tree(under).find((pid) => {
    const words = bare(words_of(pid).join(" "));
    return pid !== under && !taken.has(pid) && ends.some((end) => words.endsWith(end));
  });
  if (root === undefined) {
    return null;
  }
  taken.add(root);
  const cgroup = cgroup_make("command-" + folder_of(call.id)) ?? undefined;
  if (cgroup !== undefined) {
    try {
      for (let moved = new Set<number>(), more = tree(root); more.length > 0; more = tree(root).filter((pid) => !moved.has(pid))) {
        more.forEach((pid) => {
          moved.add(pid);
          fs.writeFileSync(path.join(cgroup, "cgroup.procs"), String(pid));
        });
      }
    } catch {
      cgroup_remove(cgroup);
      return { root: process_name(root) };
    }
  }
  return { root: process_name(root), cgroup };
}

function text_in(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}
