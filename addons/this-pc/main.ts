import type { FromAddon, ToAddon } from "../../protocol/addon.ts";
import { meter, type Reading } from "./measure.ts";

const SHARED_MS = 1000;

// its working folder is on the disk Monland keeps its data on
const now = meter("/", ".");
let last: { at: number; reading: Promise<Reading> } | null = null;

function send(msg: FromAddon): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function read(): Promise<Reading> {
  if (last === null || performance.now() - last.at >= SHARED_MS) {
    last = { at: performance.now(), reading: now() };
  }
  return last.reading;
}

for await (const line of console) {
  const got: unknown = JSON.parse(line);
  const msg = got as ToAddon;
  switch (msg.$) {
    case "hello":
      send({ $: "ready" });
      break;
    case "ping":
      send({ $: "pong" });
      break;
    case "stop":
      process.exit(0);
    case "call":
      void read().then((reading) => send({ $: "result", id: msg.id, out: { text: JSON.stringify(reading), fail: false } }));
      break;
  }
}
process.exit(0);
