import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export type Loaded = { dir: string; busy: number; free: number };

export class Load {
  private readonly now: Loaded = { dir: fs.mkdtempSync(path.join(os.tmpdir(), "load-")), busy: 0, free: 12 };
  // (a thread of its own: a test busy for a moment would stop this computer's clock)
  private readonly ticks = new Worker(new URL("./load-ticks.ts", import.meta.url).href);
  readonly ready: Promise<void>;

  constructor() {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.ready = promise;
    this.ticks.onmessage = () => resolve();
    this.ticks.unref();
    this.ticks.postMessage(this.now);
  }

  set busy(part: number) {
    this.now.busy = part;
    this.ticks.postMessage(this.now);
  }

  set free(gb: number) {
    this.now.free = gb;
    this.ticks.postMessage(this.now);
  }

  get under(): string[] {
    return ["unshare", "--mount", "sh", "-c", "mount --bind \"$0/stat\" /proc/stat && mount --bind \"$0/meminfo\" /proc/meminfo && exec \"$@\"", this.now.dir];
  }
}
