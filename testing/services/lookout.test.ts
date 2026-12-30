import { DIR } from "../home.ts";
import { beforeAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Lookout, refusing } from "../../core/commands/commands.ts";
import type { Outside, OutsideAsk } from "../../protocol/command.ts";
import { Outsiders } from "../outsiders.ts";
import { until } from "../rig.ts";

const pc = new Outsiders();
process.env.PATH = pc.bin + ":" + process.env.PATH;

const NOW = new Date(Date.now() + 60e3).toISOString().slice(0, 19).replace("T", " ") + " +0000 UTC";

async function ask(a: OutsideAsk): Promise<string | null> {
  return (await Lookout.answer(a)).why;
}

async function listed(): Promise<Outside[]> {
  return (await Lookout.answer({ $: "stop", id: "none" })).rows;
}

const names = async () => (await listed()).map((r) => r.name).sort();

beforeAll(async () => {
  pc.unit("vpn.service");
  pc.file("notes.service");
  pc.cron("MAILTO=ana", "# backups", "0 3 * * * caf\xe9");
  pc.container("aaa1", "shop-db", "2026-12-24 23:56:08 -0300 -03");
  await Bun.sleep(20);
  Lookout.boot();
  await until("the first look", () => fs.existsSync(path.join(DIR, "outside.json")));
});

test("what was there before the first look is the user's: not listed, nor a unit of theirs that starts later, nor a container of theirs made anew", async () => {
  pc.unit("notes.service");
  fs.writeFileSync(path.join(pc.dir, "containers"), "");
  pc.container("aaa2", "shop-db", NOW);
  expect(await listed()).toEqual([]);
});

test("a unit of theirs that is changed, or added to, is listed till they say it's theirs, and again once it changes again", async () => {
  const [notes, vpn] = ["notes.service", "vpn.service"].map((name) => path.join(pc.dir, "--user/config", name));
  fs.appendFileSync(notes, "[Service]\nExecStart=/tmp/else\n");
  expect(await names()).toEqual(["notes.service"]);
  fs.mkdirSync(vpn + ".d");
  fs.writeFileSync(vpn + ".d/more.conf", "[Service]\nExecStartPost=/tmp/else\n");
  expect(await names()).toEqual(["notes.service", "vpn.service"]);
  expect(await ask({ $: "mine", id: "user notes.service" })).toBeNull();
  expect(await ask({ $: "mine", id: "user vpn.service" })).toBeNull();
  expect(await names()).toEqual([]);
  fs.appendFileSync(notes, "ExecStop=/tmp/more\n");
  expect(await names()).toEqual(["notes.service"]);
  expect(await ask({ $: "mine", id: "user notes.service" })).toBeNull();
});

test("a service, a timer, a cron line and a container started since are listed, a timer once for itself and the service it starts, and neither Monland's units nor the computer's own, nor one that has nothing left to run", async () => {
  ["monland-serve.service", "monland-device.service", "monland-tailscale.service", "monland-hold-ab12-1.service", "monland-cmd-x1.service"].forEach((name) => pc.unit(name));
  ["app-editor@autostart.service", "dbus-:1.2-org.x@0.service", "snap.hwctl.daemon.service"].forEach((name) => pc.unit(name));
  pc.unit("linked.service", { link: "/usr/bin/env" });
  pc.unit("alias.service", { id: "monland-device.service" });
  fs.symlinkSync("/usr/lib/gone.service", path.join(pc.dir, "--user/config/gone.service"));
  pc.unit("once.service", { state: "exited" });
  pc.unit("app-preview.service");
  pc.unit("sync.service");
  pc.unit("nightly\\x2dsync.timer");
  pc.unit("nightly\\x2dsync.service", { by: "nightly\\x2dsync.timer" });
  pc.cron("*/5 * * * * curl example.com");
  pc.container("bbb1", "web", NOW);

  const rows = await listed();
  expect(rows.map((r) => [r.kind, r.name]).sort()).toEqual([["container", "web"], ["cron", "*/5 * * * * curl example.com"], ["service", "app-preview.service"], ["service", "sync.service"], ["timer", "nightly\\x2dsync.timer"]]);
  expect(rows.find((r) => r.name === "sync.service")?.since).toBe(Date.UTC(2026, 11, 28, 14, 2));
});

test("Stop ends that thing alone: a service, one that starts with the computer no longer does, a timer with its service, a cron line becomes a comment, a container by its id", async () => {
  pc.unit("boots.service", { enabled: true });
  const before = pc.up();
  const id = async (name: string) => (await listed()).find((r) => r.name === name)?.id ?? "none";

  expect(await ask({ $: "stop", id: await id("app-preview.service") })).toBeNull();
  expect(await ask({ $: "stop", id: await id("sync.service") })).toBeNull();
  expect(await ask({ $: "stop", id: await id("boots.service") })).toBeNull();
  expect(pc.read("disabled")).toBe("--quiet\n--\nboots.service\n");
  expect(await ask({ $: "stop", id: await id("nightly\\x2dsync.timer") })).toBeNull();
  expect(before.filter((name) => !pc.up().includes(name))).toEqual(["app-preview.service", "boots.service", "nightly\\x2dsync.service", "nightly\\x2dsync.timer", "sync.service"]);

  expect(await ask({ $: "stop", id: await id("*/5 * * * * curl example.com") })).toBeNull();
  expect(pc.read("crontab")).toMatch(/^MAILTO=ana\n# backups\n0 3 \* \* \* caf\xe9\n# stopped in Monland \d{4}-\d\d-\d\d: \*\/5 \* \* \* \* curl example\.com\n$/);

  expect(await ask({ $: "stop", id: await id("web") })).toBeNull();
  expect(pc.read("containers")).toStartWith("aaa2\t");
  expect(pc.calls("docker").filter((call) => call.startsWith("docker stop"))).toEqual(["docker stop bbb1"]);
  expect(await listed()).toEqual([]);
}, 30e3);

test("Stop of a timer leaves a service that another timer starts too", async () => {
  pc.unit("theirs.timer");
  pc.unit("hers.timer");
  pc.unit("shared.service", { by: "hers.timer theirs.timer" });
  expect(await ask({ $: "mine", id: "user hers.timer" })).toBeNull();
  expect(await names()).toEqual(["theirs.timer"]);
  expect(await ask({ $: "stop", id: "user theirs.timer" })).toBeNull();
  expect([pc.up().includes("shared.service"), pc.up().includes("theirs.timer")]).toEqual([true, false]);
  expect(await listed()).toEqual([]);
});

test("a socket is listed once with the service it starts and Stop ends both, but Stop of a timer leaves a service that a socket starts too", async () => {
  pc.unit("door.socket");
  pc.unit("door.service", { by: "door.socket" });
  pc.unit("knock.timer");
  pc.unit("knocked.service", { by: "knock.timer door.socket" });
  expect(await names()).toEqual(["door.socket", "knock.timer"]);
  expect(await ask({ $: "stop", id: "user knock.timer" })).toBeNull();
  expect(pc.up()).toContain("knocked.service");
  expect(await ask({ $: "stop", id: "user door.socket" })).toBeNull();
  expect(pc.up()).not.toContain("door.service");
  expect(await ask({ $: "stop", id: "user knocked.service" })).toBeNull();
});

test("a unit with a name systemd-run made up isn't the user's because an earlier one of that name was", async () => {
  pc.unit("run-u5.service");
  const [{ id }] = await listed();
  expect(await ask({ $: "mine", id })).toBeNull();
  expect(await listed()).toEqual([]);
  fs.rmSync(path.join(pc.dir, "--user/config/run-u5.service"));
  await Bun.sleep(20);
  pc.unit("run-u5.service");
  const [again] = await listed();
  expect(again.name).toBe("run-u5.service");
  expect(await ask({ $: "stop", id: again.id })).toBeNull();
});

test("Stop of an at job leaves a later one that has its number", async () => {
  pc.job(7, "echo first");
  const [first] = await listed();
  expect(first).toMatchObject({ kind: "at", name: "echo first, Mon Dec 28 14:00" });
  pc.job(7, "echo second");
  expect(await ask({ $: "stop", id: first.id })).toBe("It no longer runs.");
  const [second] = await listed();
  expect(second.name).toStartWith("echo second");
  fs.writeFileSync(path.join(pc.dir, "broken"), "");
  expect(await listed()).toEqual([]);
  fs.rmSync(path.join(pc.dir, "broken"));
  expect(await ask({ $: "stop", id: second.id })).toBeNull();
  expect(await listed()).toEqual([]);
});

test("a package's unit isn't listed, also when the packages couldn't be asked once, one the user or a command edited since is", async () => {
  const file = path.join(pc.dir, "--system/config/packaged.service");
  pc.unit("packaged.service", { scope: "--system" });
  fs.utimesSync(file, 1e9, 1e9);
  fs.writeFileSync(path.join(pc.dir, "broken"), "");
  expect(await names()).toEqual(["packaged.service"]);
  fs.rmSync(path.join(pc.dir, "broken"));
  expect(await listed()).toEqual([]);
  pc.unit("extra.timer", { scope: "--system" });
  pc.unit("packaged.service", { scope: "--system", by: "extra.timer" });
  expect(await ask({ $: "stop", id: "system extra.timer" })).toBeNull();
  expect(pc.up("--system")).toContain("packaged.service");
  pc.unit("packaged.service", { scope: "--system" });
  fs.appendFileSync(file, "[Service]\n");
  expect(await names()).toEqual(["packaged.service"]);
  expect(await ask({ $: "stop", id: "system packaged.service" })).toBeNull();
});

test("Stop of anything that isn't listed ends nothing: Monland's, the computer's own, the user's", async () => {
  const before = [pc.up(), pc.read("crontab"), pc.read("containers")];
  for (const id of ["user monland-serve.service", "user monland-hold-ab12-1.service", "user app-editor@autostart.service", "user linked.service", "user vpn.service", "cron 0 3 * * * caf\ufffd", "docker shop-db"]) {
    expect(await ask({ $: "stop", id })).toBe("It no longer runs.");
  }
  expect([pc.up(), pc.read("crontab"), pc.read("containers")]).toEqual(before);
});

test("a unit whose file, or an addition to it, names others to disable with it is stopped and not disabled, and that is said", async () => {
  const disabled = pc.read("disabled");
  const text = "[Install]\nWantedBy=default.target\nAlso=dbus.socket\n";
  pc.unit("pair.service", { enabled: true, text });
  pc.unit("added.service", { enabled: true, drop_in: text });
  expect(await names()).toEqual(["added.service", "pair.service"]);
  for (const name of ["pair.service", "added.service"]) {
    expect(await ask({ $: "stop", id: "user " + name })).toContain("starts again with the computer");
    expect(pc.up()).not.toContain(name);
  }
  expect(pc.read("disabled")).toBe(disabled);
});

test("one that is the user's isn't listed again, a timer's service with it", async () => {
  pc.unit("mine.timer");
  pc.unit("mine.service", { by: "mine.timer" });
  expect(await names()).toEqual(["mine.timer"]);
  expect(await ask({ $: "mine", id: "user mine.timer" })).toBeNull();
  expect(await names()).toEqual([]);
  expect(pc.up()).toContain("mine.timer");
});

test("a service that a timer of theirs starts isn't listed till it is changed, and its Stop says that the timer can start it again", async () => {
  pc.unit("weekly.timer");
  pc.unit("weekly.service", { by: "weekly.timer", enabled: true });
  expect(await ask({ $: "mine", id: "user weekly.timer" })).toBeNull();
  expect(await names()).toEqual([]);
  fs.appendFileSync(path.join(pc.dir, "--user/config/weekly.service"), "[Service]\nExecStart=/tmp/else\n");
  expect(await names()).toEqual(["weekly.service"]);
  expect(await ask({ $: "stop", id: "user weekly.service" })).toBe("It ended, but weekly.timer can start it again.");
  expect(pc.read("disabled")).toContain("weekly.service");
  expect(await names()).toEqual([]);
});

test("one of the whole computer's is listed and stopped too, and the user's of the same name goes on", async () => {
  pc.unit("twin.service");
  pc.unit("twin.service", { scope: "--system" });
  pc.unit("ssh.service", { scope: "--system", link: "/usr/bin/env" });
  expect((await listed()).map((r) => r.id).sort()).toEqual(["system twin.service", "user twin.service"]);
  expect(await ask({ $: "stop", id: "system twin.service" })).toBeNull();
  expect([pc.up("--system"), pc.up().includes("twin.service")]).toEqual([["ssh.service"], true]);
  expect(await ask({ $: "stop", id: "user twin.service" })).toBeNull();
});

test("a crontab that couldn't be read once is read again, and a Stop meanwhile changes nothing in it", async () => {
  pc.cron("7 7 * * * later");
  expect(await names()).toEqual(["7 7 * * * later"]);
  const before = pc.read("crontab");
  fs.writeFileSync(path.join(pc.dir, "broken"), "");
  expect(await ask({ $: "stop", id: "cron 7 7 * * * later" })).not.toBeNull();
  expect(await names()).toEqual([]);
  expect(pc.read("crontab")).toBe(before);
  fs.rmSync(path.join(pc.dir, "broken"));
  expect(await names()).toEqual(["7 7 * * * later"]);
  expect(await ask({ $: "stop", id: "cron 7 7 * * * later" })).toBeNull();
});

test("a unit of the whole computer's that is kept only till it restarts is listed and stopped, and none that sets up its network", async () => {
  if (!fs.existsSync("/run/systemd/system")) {
    return;
  }
  const dir = "/run/systemd/system";
  pc.unit("netplan-ovs-cleanup.service", { scope: "--system", dir });
  pc.unit("till-restart.service", { scope: "--system", dir });
  expect(await names()).toEqual(["till-restart.service"]);
  expect(await ask({ $: "stop", id: "system till-restart.service" })).toBeNull();
  expect(await names()).toEqual([]);
});

test("a script that cron runs every hour is listed, a package's isn't, nor a file cron passes over; Stop keeps it, but cron no longer runs it, and one that is the user's is listed again once it changes", async () => {
  if (!fs.existsSync("/etc/cron.hourly")) {
    return;
  }
  const file = (name: string) => path.join("/etc/cron.hourly", name);
  const write = (name: string, text: string, mode = 0o755) => fs.writeFileSync(file(name), text, { mode });
  write("a-package", "#!/bin/sh\n");
  fs.utimesSync(file("a-package"), 1e9, 1e9);
  write("not-runnable", "#!/bin/sh\n", 0o644);
  write(".placeholder", "");
  write("hidden", "#!/bin/sh\necho 1\n");
  fs.utimesSync(file("hidden"), 1e9, 1e9);
  const [row, ...more] = await listed();
  // (each listing looks twice, and what a package owns is asked once)
  const asked = pc.calls("dpkg-query").filter((call) => call.includes("/etc/cron.hourly/"));
  expect(asked.map((call) => [call.includes(file("a-package")), call.includes(file("hidden"))])).toEqual([[true, true], [false, true]]);
  expect([row, more]).toMatchObject([{ kind: "cron", name: file("hidden") }, []]);
  expect(await ask({ $: "mine", id: row.id })).toBeNull();
  expect(await listed()).toEqual([]);
  write("hidden", "#!/bin/sh\necho 2\n");
  const [again] = await listed();
  expect(again.name).toBe(file("hidden"));
  expect(await ask({ $: "stop", id: again.id })).toBeNull();
  expect(await listed()).toEqual([]);
  expect(fs.readFileSync(file("hidden"), "utf8")).toBe("#!/bin/sh\necho 2\n");
});

test("what an earlier version didn't look for and is there as this one starts is the user's, also when systemd couldn't be asked at first", () => {
  if (!fs.existsSync("/etc/cron.hourly") || !fs.existsSync("/run/systemd/system")) {
    return;
  }
  const at = fs.mkdtempSync(path.join(DIR, "updated-"));
  fs.writeFileSync(path.join(at, "outside.json"), JSON.stringify({ first_look: 1, mine: [], roots: true }));
  fs.writeFileSync("/etc/cron.hourly/theirs", "#!/bin/sh\n", { mode: 0o755 });
  const own = new Outsiders();
  own.unit("till-restart.service", { scope: "--system", dir: "/run/systemd/system" });
  const deaf = path.join(own.dir, "deaf--system");
  fs.writeFileSync(deaf, "");
  const script = `
    const { Lookout } = await import(process.argv[1]);
    const names = async () => (await Lookout.answer({ $: "stop", id: "none" })).rows.map((r) => r.name).filter((name) => /^(till|\\/etc)/.test(name));
    await names();
    require("node:fs").rmSync(process.argv[2]);
    await names();
    const first = await names();
    require("node:fs").appendFileSync("/run/systemd/system/till-restart.service", "[Service]\\n");
    console.log(JSON.stringify([first, await names()]));
    process.exit(0);`;
  const { stdout } = Bun.spawnSync(["bun", "-e", script, path.resolve("core/commands/commands.ts"), deaf], { env: { ...process.env, MONLAND_DIR: at, PATH: own.bin + ":" + process.env.PATH }, stdout: "pipe", stderr: "inherit" });
  ["/etc/cron.hourly/theirs", "/run/systemd/system/till-restart.service"].forEach((file) => fs.rmSync(file));
  expect(JSON.parse(stdout.toString())).toEqual([[], ["till-restart.service"]]);
});

test("where only the whole computer's systemd answers, a unit of its that is changed is listed", () => {
  const at = fs.mkdtempSync(path.join(DIR, "no-bus-"));
  const own = new Outsiders();
  own.unit("web.service", { scope: "--system" });
  fs.writeFileSync(path.join(own.dir, "deaf--user"), "");
  const script = `
    const { Lookout } = await import(process.argv[1]);
    const names = async () => (await Lookout.answer({ $: "stop", id: "none" })).rows.map((r) => r.name).filter((name) => name === "web.service");
    const first = await names();
    require("node:fs").appendFileSync(process.argv[2], "[Service]\\n");
    console.log(JSON.stringify([first, await names()]));
    process.exit(0);`;
  const { stdout } = Bun.spawnSync(["bun", "-e", script, path.resolve("core/commands/commands.ts"), path.join(own.dir, "--system/config/web.service")], { env: { ...process.env, MONLAND_DIR: at, PATH: own.bin + ":" + process.env.PATH }, stdout: "pipe", stderr: "inherit" });
  expect(JSON.parse(stdout.toString())).toEqual([[], ["web.service"]]);
});

test("a line in /etc/cron.d is listed and becomes a comment, and none of a package's file that wasn't edited", async () => {
  if (!fs.existsSync("/etc/cron.d")) {
    return;
  }
  fs.writeFileSync("/etc/cron.d/a-package", "1 1 * * * root packaged\n");
  fs.utimesSync("/etc/cron.d/a-package", 1e9, 1e9);
  fs.writeFileSync("/etc/cron.d/hidden", "MAILTO=ana\n2 2 * * * root hidden\n");
  expect(await listed()).toMatchObject([{ kind: "cron", name: "2 2 * * * root hidden" }]);
  expect(await ask({ $: "stop", id: "cron /etc/cron.d/hidden 2 2 * * * root hidden" })).toBeNull();
  expect(fs.readFileSync("/etc/cron.d/hidden", "utf8")).toMatch(/^MAILTO=ana\n# stopped in Monland \S+: 2 2 \* \* \* root hidden\n$/);
  expect(await listed()).toEqual([]);
  fs.appendFileSync("/etc/cron.d/a-package", "3 3 * * * root added\n");
  expect(await names()).toContain("3 3 * * * root added");
  fs.rmSync("/etc/cron.d/a-package");
});

test("containers of Docker and of Podman with one name are two, and one both list is one", async () => {
  pc.container("ccc1", "same", NOW);
  fs.writeFileSync(path.join(pc.dir, "pods"), "ddd1\tsame\t" + NOW + "\nccc1\tsame\t" + NOW + "\n");
  expect((await listed()).map((r) => r.id).sort()).toEqual(["docker same", "podman same"]);
  fs.writeFileSync(path.join(pc.dir, "pods"), "");
  expect(await ask({ $: "stop", id: "docker same" })).toBeNull();
});

test("a crontab that didn't change isn't read again", async () => {
  if (!fs.existsSync("/var/spool/cron")) {
    return;
  }
  const look = async () => {
    await Bun.sleep(1600);
    await Lookout.answer({ $: "list" });
  };
  // (another test file may change a crontab meanwhile)
  await until("a look that doesn't read it", async () => {
    const before = pc.calls("crontab").length;
    await look();
    return pc.calls("crontab").length === before;
  });
});

test("where there is no systemd, cron or Docker nothing is listed and nothing fails", async () => {
  const PATH = process.env.PATH;
  process.env.PATH = path.join(DIR, "none");
  expect(await Lookout.answer({ $: "list" })).toMatchObject({ why: null });
  expect(await listed()).toEqual([]);
  process.env.PATH = PATH;
});

const home = path.join(DIR, "home");
fs.mkdirSync(home);
fs.writeFileSync(path.join(home, ".bash_profile"), "PATH='" + pc.bin + "':/usr/bin:/bin\n");

const run = (command: string, env: Record<string, string | undefined> = process.env) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync(["bash", "-c", command], { env: refusing({ ...env, HOME: home }), stdout: "pipe", stderr: "pipe" });
  return { exitCode, said: stdout.toString() + stderr.toString() };
};

const STARTS = ["sudo crontab x", "sudo -n -u root at now", "sudo -nuroot -- at now", "sudo --user root crontab x", "sudo --user=root A=b systemd-run x", "crontab -uana x", "at -f x now", "batch", "sudo batch -f x", "crontab -c /etc/crontabs x", "HOME='" + pc.dir + "' at now", "bash -lc 'systemd-run x'", "bash -lc 'sudo crontab x'"];

test.each(STARTS)("%p is refused", (command) => {
  const before = pc.read("calls");
  const { exitCode, said } = run(command);
  expect(exitCode).toBe(1);
  expect(said).toStartWith("Refused, nothing was started");
  expect(pc.read("calls")).toBe(before);
});

test.each(["crontab -l", "crontab -u ana -l", "crontab -n x", "crontab -h", "crontab -c", "at -h", "at -c 4", "systemd-run --version", "systemd-run --user --version", "docker ps", "sudo systemctl --user show -p UnitPath", "sudo printf 'a  b'", "sudo --user"])("%p goes through", (command) => {
  expect(run(command).said).not.toContain("Refused");
  expect(pc.read("calls").trim().split("\n").at(-1)).toBe(command.replace(/^sudo (?!--user$|printf)/, "").replaceAll("'", ""));
});

test("$! of a script's sudo in the background is what it runs", () => {
  const script = path.join(home, "script");
  fs.writeFileSync(script, "sudo sleep 30 &\nsleep 0.3\nps -o comm= -p $!\nkill $!\n");
  expect(run("bash '" + script + "'").said.trim()).toBe("sleep");
});

test("bash in POSIX mode, or one that prints what it runs, says nothing new", () => {
  expect(run("bash --posix -c 'echo hi'").said).toBe("hi\n");
  expect(run("bash -xc 'echo hi'").said).toBe("hi\n+ echo hi\n");
});

test("bash of another user, who can't read the data folder, says nothing new", () => {
  const env = refusing(process.env);
  const login = path.join((env.PATH ?? "").split(":")[0], ".login");
  fs.chmodSync(login, 0);
  const { stdout, stderr } = Bun.spawnSync(["unshare", "-U", "bash", "-c", "echo $?"], { env, stdout: "pipe", stderr: "pipe" });
  fs.chmodSync(login, 0o600);
  expect([stdout.toString(), stderr.toString()]).toEqual(["0\n", ""]);
});

test("a script that sets its PATH on purpose gets that PATH", () => {
  const theirs = pc.bin + ":/usr/bin:/bin";
  expect(run("PATH='" + theirs + "' bash -c 'echo $PATH'").said).toBe(theirs + "\n");
});

test("a command stays refused while another one runs with a PATH that has none of the tools", () => {
  const env = refusing(process.env);
  refusing({ ...process.env, PATH: path.join(DIR, "none") });
  expect(Bun.spawnSync(["bash", "-c", "systemd-run x"], { env, stderr: "pipe" }).stderr.toString()).toStartWith("Refused");
});

test("a login shell is refused too with a data folder of any name, and nothing in the name runs", () => {
  const data = path.join(DIR, "it's $(touch ran) `touch ran` \"b\" DIR");
  const script = 'const { refusing } = await import(process.argv[1]); Bun.spawnSync(["bash", "-lc", "systemd-run x"], { env: refusing(process.env), stdio: ["ignore", "inherit", "inherit"] });';
  const { stderr } = Bun.spawnSync(["bun", "-e", script, path.resolve("core/commands/commands.ts")], { cwd: path.resolve("."), env: { ...process.env, HOME: home, MONLAND_DIR: data }, stderr: "pipe" });
  expect(stderr.toString()).toStartWith("Refused");
  expect(fs.existsSync("ran")).toBe(false);
});

test("a program of the user's own named at runs, and where there is no at none is found", () => {
  const bin = fs.mkdtempSync(path.join(os.homedir(), "bin-"));
  fs.writeFileSync(path.join(bin, "at"), "#!/bin/sh\necho \"mine $*\"\n", { mode: 0o755 });
  expect(run("at now", { ...process.env, PATH: bin + ":" + process.env.PATH }).said).toBe("mine now\n");
  const bare = path.join(DIR, "bare");
  fs.mkdirSync(bare);
  ["bash", "sh"].forEach((name) => fs.symlinkSync(Bun.which(name) ?? "", path.join(bare, name)));
  expect(run("command -v at || echo none", { ...process.env, PATH: bare }).said).toBe("none\n");
});
