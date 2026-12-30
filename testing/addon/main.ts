import * as fs from "node:fs";
import type { MonId } from "../../lib/ids.ts";
import type { FromAddon, ToAddon, Value } from "../../protocol/addon.ts";

// one grey dot; what is written after it no viewer reads
const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGM4AwAAzgDN1GaQsAAAAABJRU5ErkJggg==", "base64");

if (fs.existsSync("broken")) {
  process.exit(9);
}

let settings: Record<string, Value> = {};
let say = "";
let picture = "";
let frames = 0;
let wanted = "";

function send(msg: FromAddon): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function told(x: unknown): x is ToAddon {
  return typeof x === "object" && x !== null && "$" in x;
}

function result(id: string, text: string): void {
  send({ $: "result", id, out: { text, fail: false } });
}

function show(): void {
  if (wanted === "") {
    return;
  }
  send({ $: "frame", card: wanted, n: ++frames, type: "image/png", data: Buffer.concat([DOT, Buffer.from("picture " + picture)]).toString("base64") });
  wanted = "";
}

function called({ id, tool, input, mon, submon, folders, until }: Extract<ToAddon, { $: "call" }>): void {
  switch (tool) {
    case "echo":
      return result(id, [settings.greeting, input.text, mon, submon ?? "-", settings.token === null ? "no token" : "token of " + String(settings.token).length].join(" | "));
    case "says":
      return result(id, JSON.stringify([input.text, input.more, mon, Math.ceil(((until ?? 0) - Date.now()) / 1e3)]));
    case "fails":
      return send({ $: "result", id, out: { text: "no lamps left", fail: true, exit: 42 } });
    case "hangs":
      return fs.writeFileSync("hanging", id);
    case "folders":
      return result(id, folders.join("\n"));
    case "slow":
      fs.writeFileSync("helper", String(Bun.spawn(["sleep", "600"], { detached: true }).pid));
      return console.error("slow began");
    case "once":
      if (!fs.existsSync("ended")) {
        fs.writeFileSync("ended", "");
        process.exit(3);
      }
      return result(id, "ran after the restart");
    case "post":
      fs.appendFileSync("posted", String(input.text) + "\n");
      return result(id, "posted");
    case "say":
      say = id;
      process.stdout.write(String(input.line).replace("CALL", id) + "\n");
      if (input.waits === false) {
        result(id, "sent");
      }
  }
}

function linked({ id, starts }: Extract<ToAddon, { $: "link" }>, how: string): void {
  switch (how) {
    case "silent":
      return;
    case "crash":
      return process.exit(9);
    case "garbage":
      return void process.stdout.write(JSON.stringify({ $: "linked", id, out: { links: "all" } }) + "\n");
    case "null":
      return send({ $: "linked", id, out: null });
    default: {
      const text = (lake: string) => (lake === "coast" ? undefined : "You sail on " + lake + ".");
      const lost = starts.find((s) => s.given?.lake === undefined || s.given.lake === "dry");
      send({ $: "linked", id, out: lost !== undefined ? { no: "Nothing started: " + lost.name + " needs a lake with water." } : { links: starts.map((s) => ({ key: String(s.given?.lake), label: "The lake " + String(s.given?.lake), mark: "~" + String(s.given?.lake), text: text(String(s.given?.lake)) })) } });
    }
  }
}

for await (const line of console) {
  const msg: unknown = JSON.parse(line);
  if (!told(msg)) {
    continue;
  }
  switch (msg.$) {
    case "hello":
      settings = msg.settings;
      fs.appendFileSync("starts", process.pid + "\n");
      fs.appendFileSync("user", JSON.stringify(msg.user) + "\n");
      send({ $: "ready" });
      if (settings.watcher) {
        send({ $: "tell", id: "watch", mon: String(settings.watcher) as MonId, text: "background work of " + process.pid });
      }
      break;
    case "settings":
      settings = msg.settings;
      fs.writeFileSync("saved", JSON.stringify(msg.saved));
      fs.appendFileSync("user", JSON.stringify(msg.user) + "\n");
      console.error("told of " + JSON.stringify(settings.token));
      break;
    case "call":
      called(msg);
      break;
    case "link":
      fs.appendFileSync("links", line + "\n");
      linked(msg, fs.existsSync("how") ? fs.readFileSync("how", "utf8") : "");
      break;
    case "run":
      fs.appendFileSync("runs", line + "\n");
      break;
    case "next":
      wanted = msg.card;
      if (frames === 0) {
        show();
      }
      break;
    case "input":
      fs.appendFileSync("did", msg.inputs.map((x) => JSON.stringify(x) + "\n").join(""));
      picture += msg.inputs.map((x) => (x.$ === "text" ? x.text : x.$)).join(",") + " on " + msg.n + ";";
      show();
      break;
    case "size":
      fs.appendFileSync("sizes", (msg.size === null ? "none" : msg.size.width + "x" + msg.size.height) + "\n");
      break;
    case "act":
      fs.appendFileSync("acts", msg.action + "\n");
      fs.appendFileSync("presses", msg.press + "\n");
      console.error("pressed with " + JSON.stringify(msg.values));
      send({ $: "tell", id: "act", mon: String(settings.watcher) as MonId, text: msg.action + " " + JSON.stringify(msg.values) });
      break;
    case "cancel":
      fs.writeFileSync("cancelled", msg.id);
      console.error("cancelled");
      break;
    case "ping":
      send({ $: "pong" });
      break;
    case "stop":
      fs.writeFileSync("stopped", msg.why);
      if (settings.greeting !== "slow to stop") {
        process.exit(0);
      }
      send({ $: "save", id: "last", name: "last", value: "words", guarded: false });
      setTimeout(() => process.exit(0), 1000);
      break;
    case "answer":
      if (msg.id.startsWith("r")) {
        result(say, JSON.stringify(msg));
      } else if (msg.id === "last") {
        fs.writeFileSync("last", String(msg.ok));
      }
  }
}
