import * as fs from "node:fs";
import type { MonId } from "../../lib/ids.ts";
import type { FromAddon, Old, ToAddon } from "../../protocol/addon.ts";

type Sighting = { id: number; bird: string; kept: boolean; unsure?: true; asks?: true; check?: true };
type Call = Extract<ToAddon, { $: "call" }>;
type To = Pick<Call, "id" | "mon" | "submon">;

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

function change({ id, mon, submon }: To, now: Sighting[]): void {
  ALL.set(submon ?? mon, now);
  fs.writeFileSync(FILE, JSON.stringify([...ALL]));
  const waits = now.filter((s) => !s.kept).map((s) => (s.check === true ? { key: String(s.id), text: "The " + s.bird + " is on the map", note: "It stands by the lake, with its nest.\n\n**Not tested.** The map in winter.", name: "The " + s.bird, path: "/" + s.id, check: true as const, look: { name: ("Open the map of the " + s.bird).slice(-40), url: "https://example.com/map" }, done: "seen", answered: "answer" } : s.asks === true ? { key: String(s.id), text: "Which **" + s.bird + "**?", name: "The " + s.bird, options: ["A male", "A female"], path: "/" + s.id } : { key: String(s.id), text: "Keep the **" + s.bird + "**?", note: "It was " + s.bird + ", *" + (s.unsure === true ? "perhaps" : "surely") + "*.", needs: "Waiting for your yes", about: now.length + " seen in all", name: "Sighting " + s.id, open: "Look at it", options: ["Which " + s.bird + "?"], path: "/" + s.id, done: "keep" }));
  send({ $: "put", id, mon, submon, state: now, waits: submon === undefined ? waits : undefined, text: "Birds seen: " + now.map((s) => s.id + " " + s.bird + (s.kept ? ", kept" : "")).join("; ") });
}

function adopt(old: Old[]): void {
  fs.appendFileSync("adopted", JSON.stringify(old) + "\n");
  for (const { mon, submon, row } of old.filter((x) => !ALL.has(x.submon ?? x.mon))) {
    change({ id: crypto.randomUUID(), mon, submon }, String(row.birds).split(" ").map((bird, n) => ({ id: n + 1, bird, kept: false })));
  }
}

async function answered(call: Call): Promise<{ text: string; fail?: true } | null> {
  const { key, text, request } = call.input;
  const was = ALL.get(call.mon) ?? [];
  const bird = was.find((s) => String(s.id) === key)?.bird ?? "";
  const again = fs.existsSync("answers") && fs.readFileSync("answers", "utf8").includes(String(request));
  fs.appendFileSync("answers", JSON.stringify({ bird, text, request }) + "\n");
  while (bird.startsWith("snail") && !fs.existsSync("go")) {
    await Bun.sleep(20);
  }
  if (bird.startsWith("ghost")) {
    return { text: bird === "ghosts" ? "The lake is closed. ".repeat(100) : "The lake is closed.", fail: true };
  }
  if (bird.startsWith("sloth") && !again) {
    return null;
  }
  change(call, was.map((s) => (String(s.id) === key ? { ...s, kept: true } : s)));
  if (bird.startsWith("moth")) {
    process.exit(7);
  }
  return { text: "taken" };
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
    case "seen":
      change(call, was.map((s) => (String(s.id) === call.input.key ? { ...s, kept: true } : s)));
      return { text: "seen" };
    case "back":
      change(call, was.map((s) => (String(s.id) === call.input.key ? { ...s, kept: false } : s)));
      return { text: "back" };
    case "rename":
      change(call, was.map((s) => (String(s.id) === call.input.key ? { ...s, bird: String(call.input.bird) } : s)));
      return { text: "renamed" };
    case "doubt":
      change(call, was.map((s) => (String(s.id) === call.input.key ? { ...s, unsure: true } : s)));
      return { text: "doubted" };
    case "crash":
      return process.exit(7);
    default:
      change(call, [...was, { id: was.length + 1, bird: String(call.input.bird), kept: false, ...(call.tool === "wonder" ? { asks: true } : call.tool === "show" ? { check: true } : {}) }]);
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
      adopt(msg.old ?? []);
      while (fs.existsSync("slow")) {
        fs.readFileSync("slow", "utf8") === "drops" && [...ALL.keys()].forEach((mon) => change({ id: crypto.randomUUID(), mon: mon as MonId }, []));
        await Bun.sleep(100);
      }
      send({ $: "ready" });
      break;
    case "call": {
      const out = msg.tool === "answer" ? await answered(msg) : called(msg);
      out !== null && send({ $: "result", id: msg.id, out: { fail: false, ...out } });
      break;
    }
    case "link":
      send({ $: "linked", id: msg.id, out: { links: msg.starts.map(({ given }) => ({ key: String(given?.id), label: "The " + (ALL.get(msg.mon) ?? []).find((s) => s.id === given?.id)?.bird })) } });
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
