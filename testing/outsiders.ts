import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

type Scope = "--user" | "--system";
type Unit = { scope?: Scope; state?: string; enabled?: boolean; by?: string; link?: string; text?: string; id?: string; drop_in?: string; dir?: string };

const FAKES = {
  systemctl: `
[ ! -f "$HERE/deaf$1" ] || exit 1
cd "$HERE/$1"; shift
case "$1 $3" in
  "show UnitPath") echo "\\"$PWD/config\\" \\"$PWD/run/systemd/generator\\" /run/systemd/system" ;;
  show*) shift 4
    for name; do [ -f "up/$name" ] && cat "up/$name" && echo; done ;;
  stop*) shift; for name; do rm -f "up/$name"; done ;;
  disable*) shift; for name; do echo "$name" >> "$HERE/disabled"; done ;;
  *) exit 1 ;;
esac`,
  "systemd-run": "",
  crontab: `
TAB=$HERE/\${ROOTS:-crontab}
case "$1" in
  -l) [ ! -f "$HERE/broken" ] && cat "$TAB" ;;
  -) cat > "$TAB.new"; mv "$TAB.new" "$TAB"; [ ! -d /var/spool/cron ] || rm -rf "$(mktemp -d -p /var/spool/cron)" ;;
esac`,
  at: `
[ "$1" != -c ] || { [ ! -f "$HERE/broken" ] && cat "$HERE/job$2"; }`,
  atq: `
cat "$HERE/jobs"`,
  atrm: `
grep -v "^$1	" "$HERE/jobs" > "$HERE/jobs.new"; mv "$HERE/jobs.new" "$HERE/jobs"`,
  sudo: `
case "$*" in
  "-n crontab -l") [ -f "$HERE/roots" ] || { echo "sudo: a password is required" >&2; exit 1; } ;;
  *) [ ! -f "$HERE/meanwhile" ] || . "$HERE/meanwhile" ;;
esac
[ "$1" != -n ] || { export ROOTS=roots; shift; }
exec "$@"`,
  batch: "",
  "dpkg-query": `
[ ! -f "$HERE/broken" ] || exit 2
shift; none=0
for file; do
  case "$file" in
    /etc/cron.d/a-package|/etc/cron.hourly/a-package|*/packaged.service) echo "a-package, another: $file" ;;
    *) echo "dpkg-query: no path found matching pattern $file" >&2; none=1 ;;
  esac
done
exit $none`,
  podman: `
[ "$1" != ps ] || cat "$HERE/pods"`,
  docker: `
case "$1" in
  ps) cat "$HERE/containers" ;;
  stop) grep -v "^$2" "$HERE/containers" > "$HERE/containers.new"; mv "$HERE/containers.new" "$HERE/containers" ;;
esac`,
};

const as_word = (text: string) => (/[ \\]/.test(text) ? '"' + text.replaceAll("\\", "\\\\") + '"' : text);

export class Outsiders {
  readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), "outsiders josé-"));
  readonly bin = path.join(this.dir, "bin");

  constructor() {
    ["bin", ...["--user", "--system"].flatMap((scope) => ["up", "config", "run/systemd/generator"].map((name) => path.join(scope, name)))].forEach((name) => fs.mkdirSync(path.join(this.dir, name), { recursive: true }));
    ["crontab", "containers", "pods", "calls", "disabled", "jobs"].forEach((name) => fs.writeFileSync(path.join(this.dir, name), ""));
    for (const [name, script] of Object.entries(FAKES)) {
      const text = "#!/bin/sh\nHERE='" + this.dir + "'" + "\necho \"" + name + " $*\" >> \"$HERE/calls\"" + script + "\n";
      fs.writeFileSync(path.join(this.bin, name), text, { mode: 0o755 });
    }
  }

  unit(name: string, { scope = "--user", state = "running", enabled = false, by = "", link, text = "", id = name, drop_in, dir = path.join(this.dir, scope, "config") }: Unit = {}): void {
    const file = path.join(dir, name);
    if (!fs.existsSync(file) && !fs.lstatSync(file, { throwIfNoEntry: false })) {
      link === undefined ? fs.writeFileSync(file, text) : fs.symlinkSync(link, file);
    }
    if (drop_in !== undefined) {
      fs.writeFileSync(file + ".conf", drop_in);
    }
    const [active, sub] = state === "running" && /\.(timer|path|socket)$/.test(name) ? ["active", "waiting"] : state === "running" ? ["active", "running"] : ["active", state];
    fs.writeFileSync(path.join(this.dir, scope, "up", name), ["Id=" + id, "Names=" + [id, name].map(as_word).join(" "), "ActiveState=" + active, "SubState=" + sub, "UnitFileState=" + (enabled ? "enabled" : "static"), "TriggeredBy=" + by.split(" ").map(as_word).join(" "), "FragmentPath=" + file, "DropInPaths=" + (drop_in === undefined ? "" : as_word(file + ".conf")), "ControlGroup=", "InactiveExitTimestamp=Mon 2026-12-28 14:02:00 UTC"].join("\n") + "\n");
  }

  file(name: string): void {
    fs.writeFileSync(path.join(this.dir, "--user/config", name), "");
  }

  container(id: string, name: string, created: string): void {
    fs.appendFileSync(path.join(this.dir, "containers"), id + "\t" + name + "\t" + created + "\n");
  }

  job(n: number, command: string): void {
    fs.writeFileSync(path.join(this.dir, "jobs"), n + "\tMon Dec 28 14:00:00 2026 a ana\n");
    fs.writeFileSync(path.join(this.dir, "job" + n), "cd / || {\n}\n" + command + "\n");
  }

  cron(...lines: string[]): void {
    const { success } = Bun.spawnSync([path.join(this.bin, "crontab"), "-"], { stdin: Buffer.from(this.read("crontab") + lines.map((line) => line + "\n").join(""), "latin1") });
    if (!success) {
      throw new Error("the fake crontab failed");
    }
  }

  read(name: string): string {
    return fs.readFileSync(path.join(this.dir, name), "latin1");
  }

  up(scope: Scope = "--user"): string[] {
    return fs.readdirSync(path.join(this.dir, scope, "up")).sort();
  }

  calls(program: string): string[] {
    return this.read("calls").split("\n").filter((line) => line.startsWith(program + " "));
  }
}
