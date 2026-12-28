import * as fs from "node:fs";
import type { FromAddon, ToAddon } from "../../protocol/addon.ts";

type Sighting = { id: number; bird: string; kept: boolean; unsure?: true };
type Call = Extract<ToAddon, { $: "call" }>;

const FILE = "sightings.json";
const ALL = new Map<string, Sighting[]>(fs.existsSync(FILE) ? read(JSON.parse(fs.readFileSync(FILE, "utf8"))) : []);

function read(x: unknown): Array<[string, Sighting[]]> {
  return is_kept(x) ? x : [];
}

function is_kept(x: unknown): x is Array<[string, Sighting[]]> {
  return Array.isArray(x);
}

function is_told(x: unknown): x is ToAddon {
  return typeof x === "object" && x !== null && "$" in x;
}

function send(msg: FromAddon): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function change({ id, mon, submon }: Call, now: Sighting[]): void {
  ALL.set(submon ?? mon, now);
  fs.writeFileSync(FILE, JSON.stringify([...ALL]));
  const waits = now.filter((s) => !s.kept).map((s) => ({ key: String(s.id), text: "Keep the **" + s.bird + "**?", note: "It was " + s.bird + ", *" + (s.unsure === true ? "perhaps" : "surely") + "*.", needs: "Waiting for your yes", options: ["Which " + s.bird + "?"], path: "/" + s.id, done: "keep" }));
  send({ $: "put", id, mon, submon, state: now, waits: submon === undefined ? waits : undefined, text: "Birds seen: " + now.map((s) => s.id + " " + s.bird + (s.kept ? ", kept" : "")).join("; ") });
}

function called(call: Call): { text: string; say?: string; fail?: true } {
  const was = ALL.get(call.submon ?? call.mon) ?? [];
  switch (call.tool) {
    case "keep": {
      const bird = was.find((s) => String(s.id) === call.input.key)?.bird;
      if (bird === undefined) {
        return { text: "There is no sighting " + String(call.input.key) + ".", fail: true };
      }
      change(call, was.map((s) => (s.bird === bird ? { ...s, kept: true } : s)));
      return { text: "kept", say: "I kept the " + bird + "." };
    }
    case "rename":
      change(call, was.map((s) => (String(s.id) === call.input.key ? { ...s, bird: String(call.input.bird) } : s)));
      return { text: "renamed" };
    case "doubt":
      change(call, was.map((s) => (String(s.id) === call.input.key ? { ...s, unsure: true } : s)));
      return { text: "doubted" };
    case "crash":
      return process.exit(7);
    default:
      change(call, [...was, { id: was.length + 1, bird: String(call.input.bird), kept: false }]);
      return { text: "Logged at /m/" + call.mon + "/sightings/" + (was.length + 1) };
  }
}

for await (const line of console) {
  const msg: unknown = JSON.parse(line);
  if (!is_told(msg)) {
    continue;
  }
  switch (msg.$) {
    case "hello":
      fs.appendFileSync("starts", process.pid + "\n");
      send({ $: "ready" });
      break;
    case "call":
      send({ $: "result", id: msg.id, out: { fail: false, ...called(msg) } });
      break;
    case "mons":
      fs.appendFileSync("mons", JSON.stringify(msg.mons) + "\n");
      break;
    case "ping":
      send({ $: "pong" });
      break;
    case "stop":
      process.exit(0);
  }
}
