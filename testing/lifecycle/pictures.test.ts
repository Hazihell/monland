import { afterAll, expect, test } from "bun:test";
import { z } from "zod";
import { get, list, str } from "../../lib/json.ts";
import { chat, down, fake, Monland, ROOT, tag, until } from "../rig.ts";
import { mon_lists } from "../todo.ts";

afterAll(down);

const RED = { name: "9e5c456226aae858.png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGM4wcAAAAJcAMlDyBJGAAAAAElFTkSuQmCC" };
const GREEN = { name: "853b73f139455c7e.png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgOMEAAAGUAMlBGJ3rAAAAAElFTkSuQmCC" };
const BLUE = { name: "2b2630e71bf86363.png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYDgBAADMAMkncsFaAAAAAElFTkSuQmCC" };

async function uploaded(k: Monland, { data }: { data: string }): Promise<string> {
  const res = await fetch(k.url + "/api/media?mon=" + k.mon + "&name=image.png", { method: "POST", headers: { cookie: k.cookie }, body: Buffer.from(data, "base64") });
  return "![image.png](" + z.object({ url: z.string() }).parse(await res.json()).url + ")";
}

function pictures_after_text(body: unknown): Array<{ name: string | null; data: string }> {
  const within = (parts: unknown[]): ReturnType<typeof pictures_after_text> => parts.flatMap((part, k) => {
    const data = str(get(get(part, "source"), "data")) ?? str(get(part, "image_url"))?.split(",")[1];
    return data !== undefined ? [{ name: str(get(parts[k - 1], "text")) ?? null, data }] : within([...list(get(part, "content")), ...list(get(part, "output"))]);
  });
  return within([...list(get(body, "messages")), ...list(get(body, "input"))]);
}

for (const [vendor, model] of [["claude-api", "haiku-7.1"], ["claude-sub", "haiku-7.1"], ["openai-api", "gpt-9-vega"], ["openai-sub", "gpt-9-vega"]]) {
  test.concurrent(vendor + ": each picture of a message comes right after its link's file name, in the order of the links, one sent mid-turn too; a tool's come as they are", async () => {
    const pick = vendor + ":" + model + ":low:slow";
    const k = await Monland.up({ vendors: vendor, default_model: pick, summary_model: pick }, ROOT, { anthropic: "sk-ant-api03-test-" + tag() });
    const t = tag();
    const [red, green, blue] = [await uploaded(k, RED), await uploaded(k, GREEN), await uploaded(k, BLUE)];
    expect([red, green, blue]).toEqual([RED, GREEN, BLUE].map(({ name }) => "![image.png](/media/" + k.mon + "/" + name + ")"));

    await fake.next(t + ": go", { what: "tool", calls: [["zoom", { id: 1, n: 1 }], ["date", { id: 0 }]], pace: 3000 });
    await k.tell(t + ": go, cut off here " + blue + " and gone here " + red + ", not as in " + blue);
    await until("its first call", async () => (await fake.seen(t + ": go")).length > 0);
    expect(pictures_after_text(await fake.body(t + ": go"))).toEqual([BLUE, RED]);
    await k.tell(t + " also this " + green);
    await until("its reply", async () => (await chat(k)).at(-1)?.text === "ok", 25000);

    const [first, second, zoomed, after, steered, ...more] = pictures_after_text(await fake.body(t + " also this"));
    expect([first, second]).toEqual([BLUE, RED]);
    expect(zoomed.name).toStartWith("1+0|user: " + t + ": go");
    expect([zoomed.data, after]).toEqual([BLUE.data, { name: null, data: RED.data }]);
    expect([steered, more]).toEqual([GREEN, []]);
  }, 60e3);
}

test.concurrent("a picture in the words of an answer comes right after its file name too", async () => {
  const k = await Monland.up();
  const t = tag();
  await mon_lists(k, { action: "add", items: [{ text: "Which room?", state: "waiting", need: "Yes or no?" }] });
  const w = await until("the question", async () => (await k.team()).find((m) => m.id === k.mon)?.waiting.find((w) => w.$ === "put"));
  expect(await k.api("POST", "/api/mons/" + k.mon + "/answers", { id: crypto.randomUUID(), answers: [{ addon: "todo", key: "1", stamp: w.stamp, words: t + " this one " + await uploaded(k, GREEN) }] })).toMatchObject({ status: 200, json: { left: [] } });
  await until("its call", async () => (await fake.seen(t)).length > 0);
  expect(pictures_after_text(await fake.body(t))).toEqual([GREEN]);
});

test.concurrent.each(["message", "answer"])("a picture too big to go as it is and cut short is left out of the user's %s: its words and its other picture reach the model", async (way) => {
  const k = await Monland.up();
  const t = tag();
  const big = await new Bun.Image(Buffer.from(RED.data, "base64")).resize(3000, 2000).png().bytes();
  const words = t + " this one " + await uploaded(k, { data: Buffer.from(big.slice(0, big.length / 2)).toString("base64") }) + " or " + await uploaded(k, GREEN);
  if (way === "message") {
    await k.tell(words);
  } else {
    await mon_lists(k, { action: "add", items: [{ text: "Which room?", state: "waiting", need: "Yes or no?" }] });
    const w = await until("the question", async () => (await k.team()).find((m) => m.id === k.mon)?.waiting.find((w) => w.$ === "put"));
    expect(await k.api("POST", "/api/mons/" + k.mon + "/answers", { id: crypto.randomUUID(), answers: [{ addon: "todo", key: "1", stamp: w.stamp, words }] })).toMatchObject({ status: 200, json: { sent: [{ key: "1" }], left: [] } });
  }
  await until("its call", async () => (await fake.seen(t)).length > 0);
  expect(pictures_after_text(await fake.body(t))).toEqual([GREEN]);
});
