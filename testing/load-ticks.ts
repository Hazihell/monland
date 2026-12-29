import * as fs from "node:fs";
import * as path from "node:path";
import type { Loaded } from "./load.ts";

declare const self: Worker;

const GB = 2 ** 30;
const TICKS = 100;

let now: Loaded | null = null;
let was = [0, 0];

// in place and as long as before, so no reader finds a part of it
function put(file: string, text: string): void {
  const fd = fs.openSync(file, fs.constants.O_CREAT | fs.constants.O_WRONLY);
  fs.writeSync(fd, text, 0);
  fs.closeSync(fd);
}

function tick({ dir, busy, free }: Loaded): void {
  was = [was[0] + TICKS * busy, was[1] + TICKS * (1 - busy)];
  const kb = (bytes: number) => String(Math.round(bytes / 1024)).padStart(12, "0") + " kB";
  put(path.join(dir, "stat"), "cpu  " + [was[0], 0, 0, was[1], 0, 0, 0, 0].map((n) => String(Math.round(n)).padStart(12, "0")).join(" ") + "\n");
  put(path.join(dir, "meminfo"), "MemTotal: " + kb(16 * GB) + "\nMemAvailable: " + kb(free * GB) + "\n");
}

self.onmessage = (msg: MessageEvent<Loaded>) => {
  const first = now === null;
  now = msg.data;
  if (first) {
    tick(now);
    self.postMessage("ready");
    setInterval(() => now !== null && tick(now), 100);
  }
};
