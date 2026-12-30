import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { down, fake, Monland, old_words, ROOT, tag, until, ON_ITS_TASK } from "../rig.ts";

afterAll(down);

test.concurrent("the prompts, and what a mon, a mon's submon and a lead's submon are told and offered, say mon, submon and Monland", async () => {
  const pick = "claude-api:haiku-7.1:low:slow";
  const k = await Monland.up({ vendors: "claude-sub,claude-api", default_model: pick, summary_model: pick }, ROOT, { anthropic: "sk-ant-api03-test-" + tag() });
  const t = tag();
  await k.device("box");
  await k.tell(t + ": hello");
  await until("its turn", async () => (await fake.seen(t + ": hello")).length > 0);
  await fake.next(t + ": lead", { what: "tool", calls: [["submon", { action: "start", tasks: [{ todo: ON_ITS_TASK, task: t + ": work", name: "wk" }] }]] });
  await k.submons({ task: t + ": lead", name: "ld", model: "haiku-7.1", lead: true });
  await until("the lead's submon's run", async () => (await fake.seen(t + ": work")).length > 0);

  const prompts = fs.readdirSync(path.join(ROOT, "prompts")).map((f) => [f, old_words(fs.readFileSync(path.join(ROOT, "prompts", f), "utf8"))]);
  expect(prompts.filter(([, left]) => left.length > 0)).toEqual([]);
  const told = { [t + ": hello"]: "You are a mon: an AI agent in Monland", [t + ": lead"]: "Monland, one of the user's mons (their AI agents in Monland), started you", [t + ": work"]: "ld, a submon of Monland (one of the user's mons, their AI agents in Monland), started you" };
  for (const [asked, opening] of Object.entries(told)) {
    const body = JSON.stringify(await fake.body(asked));
    expect([asked, body.includes(opening), old_words(body)]).toEqual([asked, true, []]);
  }
});

test.concurrent("the CLI's help says mon, submon and Monland", () => {
  const help = (...args: string[]) => Bun.spawnSync([process.execPath, path.join(ROOT, "ops/cli.ts"), ...args]).stdout.toString();
  for (const args of [["help"], ["update", "help"]]) {
    const out = help(...args);
    expect([args, out.includes("monland"), old_words(out)]).toEqual([args, true, []]);
  }
});
