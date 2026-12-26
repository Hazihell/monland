import type { z } from "zod";
import { Owner } from "../auth/auth.ts";
import { Push } from "../push/push.ts";
import type { Tools } from "../tools/tools.ts";
import type { MonId } from "../../lib/ids.ts";
import type { Waiting } from "../../protocol/app.ts";
import { field_wrong, INPUTS, type Card, type AddonId, type FromAddon, type ShownCard, type Size, type Value } from "../../protocol/addon.ts";
import type { Send } from "./process.ts";

type Said = Extract<FromAddon, { $: "frame" }>;

type Frame = Pick<Said, "n" | "type"> & { at: number; bytes: Uint8Array<ArrayBuffer> };

type Open = { no: number; since: number; addon: AddonId; mon: MonId; card: Card; send: Send; frame: Frame | null; asked: boolean; waits: Set<Wait>; given: Map<string, number>; taken: Map<string, number>; turns: Set<() => void> };

type Wait = { screen: string; wake: () => void };

const MOST = 10;
const SIZE = 64 * 2 ** 10;
const ENDED_KEPT = 100;

const HELD = 10e3;
const SPARE = 1000;

const SOON = 100;

const OPEN = new Map<string, Open>();

const ENDED = new Map<string, string>();

let OPENED = Date.now();
let CHANGE: Timer | null = null;

export namespace Cards {

  export function of(mon: MonId): ShownCard[] {
    return [...OPEN.values()].flatMap(({ addon, no, mon: at, card }) => (at === mon ? [{ addon, opening: no, card }] : []));
  }

  export function waiting(mon: MonId): Waiting[] {
    return [...OPEN.values()].flatMap(({ since, addon, mon: at, card }) => (at === mon && card.waits ? [{ $: "card", since, addon, key: card.key, title: card.title }] : []));
  }

  export function put(tools: Tools, addon: AddonId, mon: MonId, card: Card, send: Send): string | null {
    const was = OPEN.get(key(addon, card.key));
    const waited = was?.card.waits === true;
    if (JSON.stringify(card).length > SIZE) {
      return "A card is " + SIZE / 2 ** 10 + " KB at most.";
    }
    if (was === undefined && [...OPEN.values()].filter((o) => o.addon === addon && o.mon === mon).length >= MOST) {
      return "It has " + MOST + " cards open in this chat already.";
    }
    const since = waited ? was.since : Date.now();
    OPEN.set(key(addon, card.key), was === undefined ? { no: ++OPENED, since, addon, mon, card, send, frame: null, asked: false, waits: new Set(), given: new Map(), taken: new Map(), turns: new Set() } : Object.assign(was, { since, mon, card }));
    change_soon(tools);
    if (card.waits && !waited) {
      Push.notify(Owner.open(), card.title, { title: addon, url: "/m/" + mon, tag: "card-" + key(addon, card.key) });
    }
    return null;
  }

  export function drop(tools: Tools, addon: AddonId, why: string | null, only?: string): void {
    const gone = [...OPEN].filter(([, o]) => o.addon === addon && (only === undefined || o.card.key === only));
    for (const [at, o] of gone) {
      OPEN.delete(at);
      ENDED.delete(at);
      why !== null && ENDED.set(at, why);
      o.waits.forEach(({ wake }) => wake());
      o.turns.forEach((wake) => wake());
    }
    [...ENDED.keys()].slice(0, -ENDED_KEPT).forEach((at) => ENDED.delete(at));
    if (gone.length > 0) {
      change_soon(tools);
    }
  }

  export function ended(addon: string, card: string): string | null {
    const at = key(addon, card);
    return OPEN.has(at) ? null : ENDED.get(at) ?? null;
  }

  export function frame(addon: AddonId, { card, n, type, data }: Said): void {
    const open = OPEN.get(key(addon, card));
    if (open !== undefined) {
      open.frame = { n, at: (open.frame?.at ?? 0) + 1, type, bytes: new Uint8Array(Buffer.from(data, "base64")) };
      open.asked = false;
      const first = new Map([...open.waits].toReversed().map((wait) => [wait.screen, wait]));
      first.forEach((wait) => {
        open.waits.delete(wait);
        wait.wake();
      });
      ask(open);
    }
  }

  export function act(addon: string, card: string, action: string, values: Record<string, Value>, press?: string): string | null {
    const open = OPEN.get(key(addon, card));
    if (open === undefined) {
      return "This card is gone.";
    }
    if (!open.card.blocks.some((b) => b.$ === "buttons" && b.buttons.some((x) => x.action === action))) {
      return "This card has no " + action + ".";
    }
    const fields = open.card.blocks.flatMap((b) => (b.$ === "inputs" ? b.fields : []));
    for (const [name, value] of Object.entries(values)) {
      const field = fields.find((f) => f.key === name);
      const why = field === undefined ? "This card has no " + name + "." : field_wrong(field, value);
      if (why !== null) {
        return why;
      }
    }
    const secrets = fields.flatMap((f) => (f.$ === "secret" && typeof values[f.key] === "string" ? [String(values[f.key])] : []));
    open.send({ $: "act", card, action, values, press }, secrets);
    return null;
  }

  export function size(addon: string, card: string, size: Size): string | null {
    const open = OPEN.get(key(addon, card));
    if (open === undefined) {
      return "This card is gone.";
    }
    open.send({ $: "size", card, size });
    return null;
  }

  export async function input(addon: string, card: string, { frame, inputs, once }: z.infer<typeof INPUTS>, signal: AbortSignal): Promise<string | null> {
    const open = OPEN.get(key(addon, card));
    const live = open?.card.blocks.find((b) => b.$ === "live");
    const [no, n] = frame.split(".").map(Number);
    if (open === undefined || live === undefined || no !== open.no || !Number.isInteger(n)) {
      return "This picture is gone.";
    }
    const taken = () => open.taken.get(once?.screen ?? "") ?? 0;
    while (once?.after !== undefined && once.after > taken()) {
      await woken(open.turns, signal);
      if (signal.aborted || OPEN.get(key(addon, card)) !== open) {
        return "This picture is gone.";
      }
    }
    if (once !== undefined && once.no <= taken()) {
      return null;
    }
    const wrong = inputs.find((x) => !live.takes.includes(x.$));
    if (wrong !== undefined) {
      return "This picture takes no " + wrong.$ + ".";
    }
    once === undefined || open.taken.set(once.screen, once.no);
    open.send({ $: "input", card, n, inputs }, inputs.flatMap((x) => (x.$ === "text" ? [x.text] : [])));
    open.turns.forEach((wake) => wake());
    return null;
  }

  // a screen may ask for its next few pictures at once: no two of them get the same one
  export async function picture(addon: string, card: string, { has, screen, spare }: { has: string; screen: string; spare: boolean }, signal: AbortSignal): Promise<Response> {
    const open = OPEN.get(key(addon, card));
    if (open === undefined || !open.card.blocks.some((b) => b.$ === "live")) {
      return Response.json({ error: "This card is gone." }, { status: 404 });
    }
    const began = Date.now();
    const fresh = () => (open.frame !== null && open.frame.at > (open.given.get(screen) ?? 0) && shown(open, open.frame) !== has ? open.frame : null);
    if (fresh() === null) {
      const { promise, resolve } = Promise.withResolvers<null>();
      const wait = { screen, wake: () => resolve(null) };
      const timer = setTimeout(wait.wake, spare ? SPARE : HELD);
      open.waits.add(wait);
      signal.addEventListener("abort", wait.wake, { once: true });
      ask(open);
      await promise;
      open.waits.delete(wait);
      open.asked = open.asked && open.waits.size > 0;
      clearTimeout(timer);
    }
    const now = signal.aborted ? null : fresh();
    const waited = String(Date.now() - began);
    if (now === null) {
      return new Response(null, { status: 204, headers: { "x-waited": waited } });
    }
    open.given.set(screen, now.at);
    return new Response(now.bytes, { headers: { "content-type": now.type, "cache-control": "no-store", "x-frame": shown(open, now), "x-waited": waited } });
  }

}

function ask(open: Open): void {
  if (!open.asked && open.waits.size > 0) {
    open.asked = true;
    open.send({ $: "next", card: open.card.key });
  }
}

async function woken(turns: Set<() => void>, signal: AbortSignal): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const wake = () => resolve(undefined);
  turns.add(wake);
  signal.addEventListener("abort", wake, { once: true });
  await promise;
  turns.delete(wake);
}

function change_soon(tools: Tools): void {
  CHANGE ??= setTimeout(() => {
    CHANGE = null;
    tools.hub.change();
  }, SOON);
}

function shown(open: Open, frame: Frame): string {
  return open.no + "." + frame.n + "." + frame.at;
}

function key(addon: string, card: string): string {
  return addon + "/" + card;
}
