import type { FromAddon, ToAddon, Use } from "../../protocol/addon.ts";
import { meter, type Reading } from "./measure.ts";

const SHARED_MS = 1000;

// its working folder is on the disk Monland keeps its data on
const now = meter("/", ".");
const ASKED = new Map<string, (uses: Use[] | null) => void>();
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

function uses(): Promise<Use[] | null> {
  const id = crypto.randomUUID();
  const { promise, resolve } = Promise.withResolvers<Use[] | null>();
  ASKED.set(id, resolve);
  send({ $: "usage", id });
  return promise;
}

async function told(mons: boolean): Promise<string> {
  const [reading, using] = await Promise.all([read(), mons ? uses() : undefined]);
  return JSON.stringify({ ...reading, using });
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
      void told(msg.input.mons === true).then((text) => send({ $: "result", id: msg.id, out: { text, fail: false } }));
      break;
    case "answer":
      ASKED.get(msg.id)?.(msg.uses ?? null);
      ASKED.delete(msg.id);
      break;
  }
}
process.exit(0);
