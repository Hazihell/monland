import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const GB = 2 ** 30;
const TICKS = 100;

// what the programs started under it read of the computer: its cores busy, a
// part of them, and its memory free, in GB of 16
export class Load {
  busy = 0;
  free = 12;
  private readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), "load-"));
  private was = [0, 0];

  constructor() {
    this.told();
    setInterval(() => this.told(), 100).unref();
  }

  get under(): string[] {
    return ["unshare", "--mount", "sh", "-c", "mount --bind \"$0/stat\" /proc/stat && mount --bind \"$0/meminfo\" /proc/meminfo && exec \"$@\"", this.dir];
  }

  private told(): void {
    const [busy, idle] = this.was = [this.was[0] + TICKS * this.busy, this.was[1] + TICKS * (1 - this.busy)];
    const kb = (bytes: number) => String(Math.round(bytes / 1024)).padStart(12, "0") + " kB";
    // in place and as long as before, so no reader finds a part of it
    this.put("stat", "cpu  " + [busy, 0, 0, idle, 0, 0, 0, 0].map((n) => String(Math.round(n)).padStart(12, "0")).join(" ") + "\n");
    this.put("meminfo", "MemTotal: " + kb(16 * GB) + "\nMemAvailable: " + kb(this.free * GB) + "\n");
  }

  private put(name: string, text: string): void {
    const fd = fs.openSync(path.join(this.dir, name), fs.constants.O_CREAT | fs.constants.O_WRONLY);
    fs.writeSync(fd, text, 0);
    fs.closeSync(fd);
  }
}
