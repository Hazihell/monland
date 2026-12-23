import { afterAll, expect, test } from "bun:test";
import type { Server } from "../../protocol/app.ts";
import { view_body, view_hear, view_new, view_tail } from "../../ui/src/view.ts";
import { down, fake, Monhive, ROOT, SUB, tag, until } from "../rig.ts";

afterAll(down);

// a page of a mon's chat that draws after every message the server sends:
// how many times each draw shows each of texts
async function drawn(k: Monhive, texts: string[]): Promise<number[][]> {
  const v = view_new(k.mon);
  const draws: number[][] = [];
  const ws = k.link("&mon=" + k.mon);
  ws.onmessage = (m) => {
    const msg: unknown = String(m.data).startsWith("{") ? JSON.parse(String(m.data)) : null;
    if (msg === null) {
      return;
    }
    view_hear(v, msg as Server);
    const rows = [...view_body(v), ...view_tail(v)].map((row) => JSON.stringify(row));
    draws.push(texts.map((text) => rows.filter((row) => row.includes(text)).length));
  };
  await until("the chat", () => v.greeted);
  return draws;
}

// the counts of a text in the draws from the first that shows it
function since(draws: number[][], k: number): number[] {
  const all = draws.map((draw) => draw[k]);
  return [...new Set(all.slice(all.findIndex((n) => n > 0)))];
}

const OPENAI = ["openai-api", { default_model: "openai-api:gpt-9-vega:low:slow" }, ""] as const;
const CLAUDE = ["claude-api", { vendors: "claude-api", default_model: "claude-api:haiku-7.1:low:slow", summary_model: "claude-api:haiku-7.1:low:slow" }, ""] as const;
const CODE = ["claude-sub", SUB, "mcp__monhive__"] as const;

test.concurrent.each([OPENAI, CLAUDE, CODE])("calls, a thought and a reply on %s are each drawn once, from their first piece on, after every message the server sends", async (_, more, prefix) => {
  const k = await Monhive.up(more, ROOT, { anthropic: "sk-ant-api03-test-" + tag() });
  const t = tag();
  const texts = ["one-" + t, "two-" + t, "Mused-" + t, "Reply-" + t];
  const draws = await drawn(k, texts);
  const shown = (at: number) => until(texts[at] + " stored", async () => draws.at(-1)?.[at] === 1 && !(await k.state()).busy);
  await fake.next(t + ": look", { what: "tool", calls: [[prefix + "search", { query: texts[0] }], [prefix + "search", { query: texts[1] }]] });
  await k.tell(t + ": look");
  await shown(1);
  await fake.next(t + ": tell", { what: "reply", think: texts[2], text: texts[3] + " is here." });
  await k.tell(t + ": tell");
  await shown(3);
  expect(texts.map((_, at) => since(draws, at))).toEqual([[1], [1], [1], [1]]);
  await k.kill();
});

test.concurrent.each([OPENAI, CLAUDE, CODE])("a reply on %s cut off midway is gone once the service is asked again", async (_, more) => {
  const k = await Monhive.up(more, ROOT, { anthropic: "sk-ant-api03-test-" + tag() });
  const t = tag();
  const texts = ["First-" + t, "asking again", "Second-" + t];
  const draws = await drawn(k, texts);
  await fake.next(t, { what: "cut", text: texts[0] + " word".repeat(40) });
  await fake.next(t, { what: "reply", text: texts[2] + " word".repeat(40) });
  await k.tell(t);
  await until("the second", () => draws.at(-1)?.[2] === 1);
  expect(since(draws, 0)).toEqual([1, 0]);
  expect(draws.filter(([first, again, second]) => first > 0 && again + second > 0)).toEqual([]);
  await k.kill();
});
