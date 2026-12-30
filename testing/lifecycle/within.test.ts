import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { process_name } from "../../lib/proc.ts";
import { END, RECORD, type CommandPage, type EndedPage, type RunningPage } from "../../protocol/command.ts";
import { chat, down, fake, gate, last_before_submon_commands, Monland, ON_ITS_TASK, procs, repo, ROOT, tag, until, waiting, type Submon } from "../rig.ts";

afterAll(down);

const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");

const list = async (k: Monland, mon = "") => (await k.api("GET", "/api/running?" + (mon === "" ? "" : "mon=" + mon))).json as RunningPage;

const open = async (k: Monland, id: string) => (await k.api("GET", "/api/running/" + id)).json as CommandPage;

const kept = (k: Monland) => fs.globSync(k.dir + "/submon-commands/*/command.json").map((file) => path.dirname(file));

async function working(k: Monland, t: string, command: string, more: object = {}): Promise<Submon> {
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command, description: "Wait at the gate " + t, ...more }]] });
  return await k.work("submon", "worker-" + t, t + ": work", repo());
}

const row = (k: Monland, t: string) => until("it in the list", async () => (await list(k)).running.find((r) => r.name.includes(t)), 15000);

const over = async (k: Monland, words: string) => (await k.api("GET", "/api/ended?ask=" + encodeURIComponent(JSON.stringify({ words })))).json as EndedPage;

const gone = (k: Monland, t: string) => until("its end in the list", async () => (await over(k, t)).rows.at(0), 15000);

// how often a submon has read a text, by the latest call that brought it
const read_of = async (text: string) => (await fake.last(text)).map((m) => m.text).join("\n").split(text).length - 1;

const results = (s: Submon) => s.logged().flatMap(({ ev }) => (ev.k === "result" ? [ev.text] : []));

for (const signal of ["SIGTERM", "SIGKILL"] as const) {
  for (const what of ["server", "device", "both"] as const) {
    test.concurrent("a submon's command goes on while the " + (what === "both" ? "server and the device are" : what + " is") + " ended by " + signal + " and started again: it runs once, the submon is told its end once, and it's listed as it runs and once it ended", async () => {
      const k = await Monland.up();
      const box = await k.device("box");
      const t = tag();
      const s = await working(k, t, "echo x >> ran-" + t + "; " + gate(t) + "; exit 3");
      const { id } = await row(k, t);
      if (what !== "server") {
        box.proc?.kill(signal);
        await box.proc?.exited;
      }
      if (what !== "device") {
        await k.kill(signal);
        expect(waiting(t)).toBe(true);
        await k.start();
        await k.login();
      }
      if (what !== "server") {
        box.start();
      }

      expect((await row(k, t)).id).toBe(id);
      expect((await open(k, id)).passed.map((x) => x.updated)).toEqual(what === "device" ? [] : [false]);
      s.open(t);
      await s.status("done");
      expect(await gone(k, t)).toMatchObject({ id, submon: s.id, submon_name: s.name, device: "", how: { $: "exit", code: 3 } });
      expect((await list(k)).running).toEqual([]);
      expect(results(s)).toEqual(["Exit code 3\n" + t + "-done"]);
      expect(read(path.join(s.worktree, "ran-" + t))).toBe("x\n");
      expect((await open(k, id)).part?.text).toBe(t + "-done\n");
    }, 90e3);
  }
}

test.concurrent("Stop ends a submon's command and the child that left its session, and the submon reads that the user stopped it", async () => {
  const k = await Monland.up();
  const t = tag();
  const child = "sleep 7" + String(Bun.hash.crc32(t) % 1e6);
  const s = await working(k, t, "setsid " + child + " > /dev/null 2>&1 & " + gate(t));
  const { id } = await row(k, t);
  expect((await open(k, id)).programs).toContain("sleep");

  expect((await k.api("POST", "/api/running/" + id + "/stop")).json).toEqual({});
  await s.status("done");
  expect([waiting(t), procs().some((p) => p.cmd === child)]).toEqual([false, false]);
  expect(results(s)).toEqual(["Exit code 137\n(stopped by the user)"]);
  expect((await gone(k, t)).how).toEqual({ $: "stopped", by: "owner" });
}, 60e3);

test.concurrent("a command whose keeper is killed ends with all it started and is listed as cut", async () => {
  const k = await Monland.up();
  const t = tag();
  await working(k, t, gate(t));
  await row(k, t);
  const keeper = procs().find((p) => p.cmd.includes(" within ") && p.cmd.includes(t));
  process.kill(keeper?.pid ?? 0, "SIGKILL");
  expect((await gone(k, t)).how).toEqual({ $: "cut" });
  expect(waiting(t)).toBe(false);
}, 60e3);

test.concurrent("a submon the user stops ends its command, which is listed as stopped by the user, not as failed", async () => {
  const k = await Monland.up();
  const t = tag();
  const s = await working(k, t, gate(t));
  await row(k, t);
  await k.api("POST", "/api/submons/" + s.id + "/stop");
  expect((await gone(k, t)).how).toEqual({ $: "stopped", by: "owner" });
  expect(waiting(t)).toBe(false);
}, 60e3);

test.concurrent("a submon's command that the computer's restart ends is listed as cut by it, not as stopped", async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "going-down-"));
  const k = await Monland.up({}, ROOT, {}, [], ["env", "PATH=" + bin + ":" + process.env.PATH]);
  const t = tag();
  const s = await working(k, t, gate(t));
  await row(k, t);
  fs.writeFileSync(path.join(bin, "systemctl"), "#!/bin/sh\nmkdir \"$0.asked\" 2>/dev/null && kill -KILL $$\n[ \"$*\" = is-system-running ] && echo stopping\nexit 1\n", { mode: 0o755 });
  await k.kill();
  // as systemd does, all in its unit at once
  const all = procs();
  const under = (pid: number): number[] => [pid, ...all.filter((p) => p.ppid === pid).flatMap((p) => under(p.pid))];
  const holder = s.holder();
  expect(holder).not.toBeNull();
  Bun.spawnSync(["kill", "-TERM", ...under(holder ?? NaN).map(String)], { stderr: "ignore" });
  await until("all of it gone", () => s.holder() === null && !waiting(t));
  await k.start();
  expect((await gone(k, t)).how).toEqual({ $: "cut", restart: true });
}, 60e3);

test.concurrent("a server its command left running is listed till it ends, and Stop ends it", async () => {
  const k = await Monland.up();
  const t = tag();
  const [left, after] = ["left-" + t, "after-" + t];
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: "(" + gate(left) + ") > /dev/null 2>&1 & echo up-" + t, description: "Start a server " + t }]] });
  await fake.next("up-" + t, { what: "tool", calls: [["Bash", { command: gate(after), description: "Then wait" }]] });
  const s = await k.work("submon", "worker-" + t, t + ": work", repo());
  await until("its next command", () => waiting(after));
  const { id } = await row(k, t);
  expect(results(s)).toEqual(["up-" + t]);
  await k.api("POST", "/api/running/" + id + "/stop");
  expect((await gone(k, t)).how).toEqual({ $: "stopped", by: "owner" });
  expect([waiting(left), waiting(after)]).toEqual([false, true]);
  s.open(after);
  await until("the submon told", async () => await read_of("stopped by the user: (" + gate(left)) === 1);
}, 60e3);

test.concurrent("a server its command left running that ends by itself is listed as ended then", async () => {
  const k = await Monland.up();
  const [t, after] = [tag(), tag()];
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: "(" + gate(t) + ") > /dev/null 2>&1 & echo up-" + t, description: "Start a server " + t }]] });
  await fake.next("up-" + t, { what: "tool", calls: [["Bash", { command: gate(after), description: "Then wait" }]] });
  const s = await k.work("submon", "worker-" + t, t + ": work", repo());
  await until("its next command", () => waiting(after));
  await row(k, t);
  s.open(t);
  const { how, at, since } = await gone(k, t);
  expect([how, at - since > 2000]).toEqual([{ $: "exit", code: 0 }, true]);
  s.open(after);
  await s.status("done");
}, 60e3);

test.concurrent("a command in the background keeps its own name and text, also when a hook of the user's changed it, and the submon is told once that the user stopped it", async () => {
  for (const hooked of [false, true]) {
    const k = await Monland.up();
    const [t, after] = [tag(), tag()];
    const command = "echo dev-" + t + "; " + gate(t);
    if (hooked) {
      const change = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { command: "nice -n 1 true; " + gate(t), description: "Wait at the gate " + t, run_in_background: true } } };
      fs.writeFileSync(path.join(k.home, ".claude/settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "grep -q dev-" + t + " && echo '" + JSON.stringify(change) + "' || true" }] }] } }));
    }
    await fake.next("running in background", { what: "tool", calls: [["Bash", { command: gate(after), description: "Then wait" }]] });
    const s = await working(k, t, command, { run_in_background: true });
    await until("its next command", () => waiting(after));
    const { id, name } = await row(k, t);
    expect([name, (await open(k, id)).command]).toEqual(["Wait at the gate " + t, command]);
    await k.api("POST", "/api/running/" + id + "/stop");
    expect((await gone(k, t)).how).toEqual({ $: "stopped", by: "owner" });
    s.open(after);
    await until("the submon told", async () => await read_of("stopped by the user: " + command) === 1);
    await k.kill();
  }
}, 90e3);

test.concurrent("a command in the background that the user stops while another of the same message runs: the submon is told", async () => {
  const k = await Monland.up();
  const [t, beside] = [tag(), tag()];
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t), description: "Server " + t, run_in_background: true }], ["Bash", { command: gate(beside), description: "Tests" }]] });
  const s = await k.work("submon", "worker-" + t, t + ": work", repo());
  await until("the one beside it", () => waiting(beside));
  await k.api("POST", "/api/running/" + (await row(k, t)).id + "/stop");
  expect((await gone(k, t)).how).toEqual({ $: "stopped", by: "owner" });
  s.open(beside);
  await until("the submon told", async () => await read_of("stopped by the user: " + gate(t)) === 1);
}, 60e3);

test.concurrent("a command that a hook of the user's changed keeps its name right after one that was refused and one on a device", async () => {
  const k = await Monland.up();
  await k.device("box");
  const t = tag();
  const change = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { command: gate(t), description: "Changed" } } };
  fs.writeFileSync(path.join(k.home, ".claude/settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "case \"$(cat)\" in *no-" + t + "*) echo refused >&2; exit 2;; *dev-" + t + "*) echo '" + JSON.stringify(change) + "';; esac" }] }] } }));
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: "echo no-" + t }], ["mcp__monland__shell", { device: "box", command: "echo on-box-" + t }]] });
  await fake.next("on-box-" + t, { what: "tool", calls: [["Bash", { command: "echo dev-" + t, description: "Wait at the gate " + t }]] });
  const s = await k.work("submon", "worker-" + t, t + ": work", repo());
  expect((await row(k, t)).name).toBe("Wait at the gate " + t);
  s.open(t);
  await s.status("done");
}, 60e3);

test.concurrent("a server that can't watch the folder of submons' commands starts, and lists them", async () => {
  const k = await Monland.up();
  await k.kill();
  // in a user namespace of its own, so no other test loses its watches
  k.proc = Bun.spawn(["unshare", "-Ur", "sh", "-c", "echo 0 > /proc/sys/user/max_inotify_instances; exec \"$@\"", "sh", "bun", k.cli, "serve", String(k.port)], { cwd: k.home, env: k.env(), stdio: ["ignore", "ignore", "ignore"] });
  await until("the server", () => k.up());
  await k.login();
  const t = tag();
  const s = await working(k, t, gate(t));
  expect(String((await row(k, t)).submon)).toBe(s.id);
  s.open(t);
  await s.status("done");
}, 60e3);

test.concurrent("a quick command is only in its chat; two at once each keep their own name; a hook runs as it is", async () => {
  const k = await Monland.up();
  const t = tag();
  const home = path.join(k.home, ".claude");
  fs.mkdirSync(home, { recursive: true });
  const seen = path.join(k.home, "hooked-" + t);
  fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "cat > " + seen + "-$$; echo \"$MONLAND_COMMAND$CLAUDE_CODE_SHELL_PREFIX\" >> " + seen + "-$$" }] }] } }));
  const wait = "until [ -f " + t + " ]; do sleep 0.05; done";
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: "echo quick", description: "Quick " + t }], ["Bash", { command: wait + " # short", description: "Short " + t }], ["Bash", { command: wait + " # short, and more", description: "Long " + t }]] });
  const s = await k.work("submon", "worker-" + t, t + ": work", repo());
  await row(k, "Short " + t);
  s.open(t);
  await s.status("done");
  const took = kept(k).map((dir): [string | undefined, number] => {
    const { since, at } = END.parse(JSON.parse(read(path.join(dir, "end.json"))));
    return [RECORD.parse(JSON.parse(read(path.join(dir, "command.json")))).name, at - since];
  });
  expect(took.map(([name]) => name)).toContain("Short " + t);
  expect(took.filter(([, ms]) => ms < 2000)).toEqual([]);
  const hooked = fs.readdirSync(k.home).filter((name) => name.startsWith(path.basename(seen))).map((name) => read(path.join(k.home, name)));
  expect(hooked.map((text) => /"hook_event_name":"PreToolUse"[^\n]*\n\n?$/.test(text))).toEqual([true, true, true]);
}, 60e3);

test.concurrent("what is in a submon's environment is in no file of its command's folder and in nothing the server tells or logs", async () => {
  const k = await Monland.up();
  const t = tag();
  const s = await working(k, t, "export API_KEY=$(echo c2VjcmV0LQ== | base64 -d)" + t + "; " + gate(t) + "; [ -n \"$API_KEY\" ]");
  const { id } = await row(k, t);
  await until("its environment", () => procs().some((p) => p.cmd.startsWith("sleep") && read("/proc/" + p.pid + "/environ").includes("secret-" + t)));
  const [dir] = kept(k);
  const files = fs.readdirSync(dir).filter((name) => name !== "sock").map((name) => read(path.join(dir, name)));
  const told = JSON.stringify([await list(k), await open(k, id)]);
  expect([...files, told].filter((text) => text.includes("secret-" + t) || text.includes("MESSAGING_TOKEN"))).toEqual([]);
  s.open(t);
  await s.status("done");
}, 60e3);

test.concurrent("a mon's Running has its own commands and its submons', never another mon's, and the team's has them all, first begun first", async () => {
  const k = await Monland.up();
  await k.device("box");
  const [own, sub, other] = [tag(), tag(), tag()];
  await fake.next(own + ": go", { what: "tool", calls: [["shell", { device: "box", command: gate(own), name: "Own " + own }]] });
  await working(k, sub, gate(sub));
  await k.tell(own + ": go");
  await row(k, own);
  const second = ((await k.api("POST", "/api/mons", { name: "Heron", about: "Waits.", prompt: "You are Heron." })).json.mon as { id: string }).id;
  await fake.next(other + ": go", { what: "tool", calls: [["shell", { device: "box", command: "echo one; echo '  two'; " + gate(other) }]] });
  await k.tell(other + ": go", second);
  await until("all three", async () => (await list(k)).running.length === 3, 15000);

  const all = (await list(k)).running;
  expect(all.map((r) => r.since)).toEqual(all.map((r) => r.since).toSorted((a, b) => a - b));
  expect((await list(k, k.mon)).running.map((r) => r.name).toSorted()).toEqual(["Own " + own, "Wait at the gate " + sub]);
  expect((await list(k, second)).running).toMatchObject([{ mon: second, name: "echo one; echo '  two'; " + gate(other), last: "two", device: "" }]);
}, 90e3);

test.concurrent("codex: a submon's command is listed with its output as it comes and goes on through a server killed; the user's Stop ends it and the child that left its session, and the submon reads that", async () => {
  const k = await Monland.on("codex");
  const t = tag();
  const child = "sleep 7" + String(Bun.hash.crc32(t) % 1e6);
  await fake.next(t + ": work", { what: "tool", calls: [["exec_command", { sandbox_permissions: "require_escalated", justification: "It serves.", cmd: "echo first-" + t + "; (setsid " + child + " > /dev/null 2>&1 &); sleep 1; echo second-" + t + "; " + gate(t) }]] });
  const s = await k.work("codex", "worker-" + t, t + ": work", repo());
  const row = await until("it in the list", async () => (await list(k)).running.find((r) => r.name.startsWith("echo first-" + t)), 20000);
  expect(row).toMatchObject({ submon: s.id, submon_name: s.name, device: "" });
  await until("its output", async () => (await open(k, row.id)).part?.text.endsWith("second-" + t + "\n"));
  await k.kill("SIGKILL");
  await k.start();
  await k.login();
  expect((await until("it still there", async () => (await list(k)).running.at(0))).id).toBe(row.id);

  expect((await k.api("POST", "/api/running/" + encodeURIComponent(row.id) + "/stop")).json).toEqual({});
  await until("it ended", () => !waiting(t) && !procs().some((p) => p.cmd === child));
  expect((await gone(k, t)).how).toEqual({ $: "stopped", by: "owner" });
  expect((await open(k, row.id)).part?.text).toContain("first-" + t + "\nsecond-" + t + "\n");
  await until("the submon told", async () => await read_of("stopped by the user: echo first-" + t) === 1);
  await s.status("done");
}, 90e3);

for (const [from, to] of [["before", "this"], ["this", "before"]] as const) {
  test.concurrent("a submon's command begun by " + from + " version goes on, runs once and is told once under " + to + " version's server", async () => {
    const root = (which: "before" | "this") => (which === "this" ? ROOT : last_before_submon_commands());
    const k = await Monland.up({}, root(from));
    const t = tag();
    const s = await working(k, t, "echo x >> ran-" + t + "; " + gate(t));
    await until("it runs", () => waiting(t));
    await Bun.sleep(2500);
    await k.kill();
    k.root = root(to);
    await k.start();
    await k.login();
    expect(waiting(t)).toBe(true);
    s.open(t);
    await s.status("done");
    expect([results(s), read(path.join(s.worktree, "ran-" + t))]).toEqual([[t + "-done"], "x\n"]);

    if (to === "before") {
      await k.kill();
      k.root = ROOT;
      await k.start();
      await k.login();
      expect(await gone(k, t)).toMatchObject({ submon: s.id, how: { $: "exit", code: 0 } });
    }
  }, 90e3);
}

for (const [whose, restarted] of [["a submon's own", "server"], ["a mon's on a device", "device"]] as const) {
  test.concurrent("the page of " + whose + " command tells the most memory it has had, also after what took it ended and the " + restarted + " was started again, and once it ended how much CPU it used on average", async () => {
    const k = await Monland.up();
    const box = await k.device("box");
    const [t, eats] = [tag(), tag()];
    // two seconds of CPU, by two programs, then 200 MB held in one line without an end
    const command = "for i in 1 2; do (ulimit -t 1; while :; do :; done); done; { head -c 200000000 /dev/zero; until [ -f " + eats + " ]; do sleep 0.05; done; } | tail -n 1 | wc -c; " + gate(t);
    let dir = path.join(box.scratch, k.mon);
    if (restarted === "server") {
      dir = (await working(k, t, command)).worktree;
    } else {
      await fake.next(t + ": go", { what: "tool", calls: [["shell", { device: "box", command, name: "Eat " + t, timeout: 1 }]] });
      await k.tell(t + ": go");
    }
    const { id } = await row(k, t);
    const less_than_now: CommandPage[] = [];
    const before = await until("the most it has had", async () => {
      const page = await open(k, id);
      const now = "use" in page.row ? page.row.use?.memory ?? 0 : 0;
      page.most !== undefined && now > page.most && less_than_now.push(page);
      return (page.most ?? 0) >= 200e6 ? page : undefined;
    }, 30e3);
    expect(before.average).toBeUndefined();
    expect(less_than_now).toEqual([]);
    fs.writeFileSync(path.join(dir, eats), "");
    await until("the memory given back", async () => ((await row(k, t)).use?.memory ?? Infinity) < 150e6, 15e3);
    if (restarted === "server") {
      await k.kill();
      await k.start();
      await k.login();
    } else {
      box.proc?.kill();
      await box.proc?.exited;
      box.start();
    }
    const after = await until("the most still told", async () => (await open(k, id)).most, 20e3);
    expect(after).toBeGreaterThanOrEqual(200e6);
    expect(after).toBeLessThan(500e6);

    fs.writeFileSync(path.join(dir, t), "");
    const { at, since } = await gone(k, t);
    const { most, average = 0 } = await open(k, id);
    expect(most).toBeGreaterThanOrEqual(after);
    const seconds = average * os.availableParallelism() * (at - since) / 1000;
    expect(seconds).toBeGreaterThan(1.9);
    expect(seconds).toBeLessThan(8);
    await k.kill();
  }, 90e3);
}

test.concurrent("a lead stopped while a command of its submon can't be ended, whose keeper went with the submon, stays stopped, and their mon is told once what still runs", async () => {
  const k = await Monland.up();
  const t = tag();
  await fake.next(t + ": lead", { what: "tool", calls: [["submon", { action: "start", tasks: [{ todo: ON_ITS_TASK, task: t + ": work", name: "worker", model: "haiku-7.1", memory: false }] }], ["Bash", { command: gate("lead-" + t) }]] });
  await fake.next(t + ": work", { what: "tool", calls: [["Bash", { command: gate(t) }]] });
  const [lead] = await k.submons({ task: t + ": lead", name: "lead", lead: true, memory: false });
  await until("both at work", () => waiting(t) && waiting("lead-" + t));
  const worker = await until("the worker", async () => (await k.listed()).find((s) => s.name === "worker"));
  await k.kill();
  const id = "stuck-" + t;
  const cgroup = fs.mkdtempSync(path.join(os.tmpdir(), "cgroup-"));
  // (no kill from inside a pid namespace ends its first process)
  fs.writeFileSync(path.join(cgroup, "cgroup.procs"), "1\n");
  const dir = path.join(k.dir, "submon-commands", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "command.json"), JSON.stringify({ id, mon: k.mon, submon: worker.id, command: "make " + t, cwd: "/tmp", device: "", since: Date.now(), unit: "", group: { keeper: "999999 1 gone", root: process_name(1), cgroup } }));
  await k.start();
  await k.login();
  await until("it in the list", async () => ((await k.api("GET", "/api/running")).json as RunningPage).running.some((r) => r.id === id));
  await k.api("POST", "/api/submons/" + lead.id + "/stop");
  const told = async () => (await chat(k)).map((m) => m.text).filter((x) => x.includes("couldn't be ended"));
  await until("their mon told", async () => (await told()).length > 0, 60e3);
  const [first, ...more] = await told();
  expect(first).toMatch(/^\[Job \S+\] this command was stopped by the user, but not all of it: \S+ \(pid 1\) couldn't be ended and still runs: make /);
  expect(more).toEqual([]);
  expect(await lead.page()).toMatchObject({ status: "stopped", runs: [{ n: 1 }] });
}, 120e3);
