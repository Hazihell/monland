import { z } from "zod";
import { parse } from "../lib/json.ts";
import type { Put } from "../protocol/addon.ts";
import { fake, tag, chat, until, type Monland } from "./rig.ts";

const ITEM = z.looseObject({ id: z.number(), text: z.string(), state: z.string(), topic: z.string().nullable(), since: z.number().optional() });
const PUTS = z.object({ $: z.literal("puts"), puts: z.array(z.object({ addon: z.string().brand<"AddonId">(), state: z.unknown() })) });
const LIST = z.object({ items: z.array(ITEM) }).nullable();

type Listed = z.infer<typeof ITEM>;

export async function mon_lists(k: Monland, args: object, mon = k.mon): Promise<void> {
  const t = tag();
  await fake.next(t, { what: "tool", calls: [["todo__list", args]] });
  await k.tell(t, mon);
  await until("its answer to " + t, async () => {
    const all = await chat(k, mon);
    return all.slice(all.findIndex((m) => m.text === t)).some((m) => m.kind === "reply");
  });
}

export function items_of(all: Put[]): Listed[] {
  return LIST.parse(all.find((x) => x.addon === "todo")?.state ?? null)?.items ?? [];
}

export async function puts(k: Monland): Promise<Put[]> {
  const ws = k.link("&mon=" + k.mon);
  try {
    return await new Promise((ok) => {
      ws.onmessage = (m) => {
        const msg = PUTS.safeParse(parse(String(m.data)));
        msg.success && ok(msg.data.puts);
      };
    });
  } finally {
    ws.close();
  }
}

export async function items(k: Monland): Promise<Listed[]> {
  return items_of(await puts(k));
}

export function app_call(k: Monland, name: string, input: object, more: object = {}, mon = k.mon): Promise<{ status: number; json: Record<string, unknown> }> {
  return k.api("POST", "/api/addons/todo/call", { mon, name, input, ...more });
}
