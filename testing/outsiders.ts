// A computer's systemd, crontab, at and Docker, faked: programs first in PATH
// that keep what they run as files in one folder, so a test can start some,
// and see what is left. Each also writes down how it was called.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

type Scope = "--user" | "--system";
type Unit = { scope?: Scope; state?: string; enabled?: boolean; by?: string; link?: string; text?: string };

const FAKES = {
  systemctl: `
cd "$HERE/$1"; shift
case "$1 $3" in
  "show UnitPath") echo "$PWD/config $PWD/run/systemd/generator" ;;
  show*) shift 4
    for name; do [ -f "up/$name" ] && cat "up/$name" && echo; done ;;
  stop*) shift; for name; do rm -f "up/$name"; done ;;
  disable*) shift; for name; do echo "$name" >> "$HERE/disabled"; done ;;
  *) exit 1 ;;
esac`,
  "systemd-run": "",
  crontab: `
case "$1" in
  -l) cat "$HERE/crontab" ;;
  -) cat > "$HERE/crontab.new"; mv "$HERE/crontab.new" "$HERE/crontab"; [ ! -d /var/spool/cron ] || rm -rf "$(mktemp -d -p /var/spool/cron)" ;;
esac`,
  at: "",
  docker: `
case "$1" in
  ps) cat "$HERE/containers" ;;
  stop) grep -v "^$2" "$HERE/containers" > "$HERE/containers.new"; mv "$HERE/containers.new" "$HERE/containers" ;;
esac`,
};

export class Outsiders {
  readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), "outsiders-"));
  readonly bin = path.join(this.dir, "bin");

  constructor() {
    ["bin", ...["--user", "--system"].flatMap((scope) => ["up", "config", "run/systemd/generator"].map((name) => path.join(scope, name)))].forEach((name) => fs.mkdirSync(path.join(this.dir, name), { recursive: true }));
    ["crontab", "containers", "calls", "disabled"].forEach((name) => fs.writeFileSync(path.join(this.dir, name), ""));
    for (const [name, script] of Object.entries(FAKES)) {
      const text = "#!/bin/sh\nHERE=" + this.dir + "\necho \"" + name + " $*\" >> $HERE/calls" + script + "\n";
      fs.writeFileSync(path.join(this.bin, name), text, { mode: 0o755 });
    }
  }

  // a unit's file, and it running unless state says else; by: the timer that
  // starts it; link: where its file really is
  unit(name: string, { scope = "--user", state = "running", enabled = false, by = "", link, text = "" }: Unit = {}): void {
    const file = path.join(this.dir, scope, "config", name);
    if (!fs.existsSync(file) && !fs.lstatSync(file, { throwIfNoEntry: false })) {
      link === undefined ? fs.writeFileSync(file, text) : fs.symlinkSync(link, file);
    }
    const [active, sub] = state === "running" && name.endsWith(".timer") ? ["active", "waiting"] : state === "running" ? ["active", "running"] : ["active", state];
    fs.writeFileSync(path.join(this.dir, scope, "up", name), ["Id=" + name, "ActiveState=" + active, "SubState=" + sub, "UnitFileState=" + (enabled ? "enabled" : "static"), "TriggeredBy=" + by, "FragmentPath=" + file, "ControlGroup=", "InactiveExitTimestamp=Mon 2026-12-28 14:02:00 UTC"].join("\n") + "\n");
  }

  file(name: string): void {
    fs.writeFileSync(path.join(this.dir, "--user/config", name), "");
  }

  container(id: string, name: string, created: string): void {
    fs.appendFileSync(path.join(this.dir, "containers"), id + "\t" + name + "\t" + created + "\n");
  }

  cron(...lines: string[]): void {
    const { success } = Bun.spawnSync([path.join(this.bin, "crontab"), "-"], { stdin: Buffer.from(this.read("crontab") + lines.map((line) => line + "\n").join("")) });
    if (!success) {
      throw new Error("the fake crontab failed");
    }
  }

  read(name: string): string {
    return fs.readFileSync(path.join(this.dir, name), "utf8");
  }

  // the units that run
  up(scope: Scope = "--user"): string[] {
    return fs.readdirSync(path.join(this.dir, scope, "up")).sort();
  }

  calls(program: string): string[] {
    return this.read("calls").split("\n").filter((line) => line.startsWith(program + " "));
  }
}
