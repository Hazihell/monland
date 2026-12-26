import type { ToAddon } from "../../protocol/addon.ts";
import { no_window } from "./chrome.ts";
import { Download } from "./download.ts";
import { Downloads } from "./files.ts";
import { Passwords } from "./passwords.ts";
import { owners, remembered, stop, sweep } from "./tabs.ts";
import { called, control, revive, set } from "./tools.ts";
import { cancelled, visited } from "./visit.ts";
import { answered, log, send } from "./wire.ts";

const SWEEP_MS = 60e3;
const HANDED_MS = 12 * 3600e3;

let idle_ms = 0;

function taken({ settings, user }: Extract<ToAddon, { $: "hello" | "settings" }>): boolean {
  const text = (key: string) => String(settings[key] ?? "").trim();
  idle_ms = Math.max(0.01, Number(settings.idle) || 1) * 60e3;
  return set({ scale: settings.scale === "Fast" ? 1 : 2, program: text("program"), languages: text("languages"), zone: text("zone"), user });
}

async function heard(msg: ToAddon): Promise<void> {
  switch (msg.$) {
    case "hello": {
      taken(msg);
      Passwords.known(msg.saved);
      send({ $: "ready" });
      send({ $: "notice", text: no_window() });
      const left = remembered().flatMap(({ owner, hand }) => (hand === undefined || owner.at < Date.now() - HANDED_MS ? [] : [{ owner, hand }]));
      left.length > 0 && await revive(left);
      const again = async () => {
        await sweep(idle_ms).catch((err: unknown) => log("idle tabs couldn't be closed: " + String(err)));
        Downloads.sweep();
        setTimeout(() => void again(), Math.min(SWEEP_MS, idle_ms));
      };
      await again();
      return;
    }
    case "settings":
      Passwords.known(msg.saved);
      if (taken(msg)) {
        await stop();
        await revive();
      }
      return;
    case "call":
      send({ $: "result", id: msg.id, out: await (msg.until === undefined ? called(msg) : visited(msg, msg.until)) });
      return;
    case "cancel":
      cancelled(msg.id);
      return;
    case "act": {
      const watched = owners().find((o) => o.watch?.is(msg.card));
      if (watched !== undefined) {
        await control(watched, msg.press);
        return;
      }
      await (Download.is(msg.card) ? Download.act(msg.action) : owners().find((o) => o.hand?.is(msg.card))?.hand?.act(msg.action));
      return;
    }
    case "next":
      owners().forEach((o) => (o.hand?.is(msg.card) ? o.hand.next() : o.watch?.is(msg.card) && o.watch.next()));
      return;
    case "input":
      owners().find((o) => o.hand?.is(msg.card))?.hand?.input(msg.n, msg.inputs);
      return;
    case "size":
      await owners().find((o) => o.hand?.is(msg.card))?.hand?.fills(msg.size);
      return;
    case "answer":
      answered(msg);
      return;
    case "ping":
      send({ $: "pong" });
      return;
    case "stop":
      await stop();
      process.exit(0);
  }
}

// with Monland killed outright, a write here would be an uncaught EPIPE
process.stdout.on("error", () => {});
for await (const line of console) {
  const msg: unknown = line === "" ? {} : JSON.parse(line);
  heard(msg as ToAddon).catch((err: unknown) => log(String(err)));
}
await stop();
process.exit(0);
