import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { down, fake, Monhive, ROOT, tag, until } from "../rig.ts";

afterAll(down);

// the words a model is never told for a mon, a submon and the app
const OLD = /\b(?:sub)?agents?\b|\bworkers?\b|montroop|\btroop\b/gi;

// where they may stand: the one definition, names from outside, paths,
// and the CLI and git names the app still has
const KEPT = [
  /\bAI agents?\b/g,
  /AGENTS\.md|\.agents\/skills|agent-browser/g,
  /(?<![\w.])~?\/[^\s"'`\\,]+/g,
  /`troop [a-z ]+`|`troop`|troop (?:device|message|notify|subagent)\b|troop\/<name>|troop\.rebuildable/g,
];

// each old word left in text, with what's around it
function old(text: string): string[] {
  const left = KEPT.reduce((t, kept) => t.replace(kept, ""), text.replace(/<chat>[\s\S]*?<\/chat>/g, ""));
  return [...left.matchAll(OLD)].map((m) => left.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40));
}

test.concurrent("the prompts, and what a mon, a mon's submon and a lead's submon are told and offered, say mon, submon and Monhive", async () => {
  const pick = "claude-api:haiku-5.5:low:slow";
  const k = await Monhive.up({ vendors: "claude-sub,claude-api", pick, compactor: pick }, ROOT, { anthropic: "sk-ant-api03-test-" + tag() });
  const t = tag();
  await k.device("box");
  await k.tell(t + ": hello");
  await until("its turn", async () => (await fake.seen(t + ": hello")).length > 0);
  await fake.next(t + ": lead", { what: "tool", calls: [["submon", { action: "start", tasks: [{ task: t + ": work", name: "wk" }] }]] });
  await k.submons({ task: t + ": lead", name: "ld", model: "haiku-5.5", lead: true });
  await until("the lead's submon's run", async () => (await fake.seen(t + ": work")).length > 0);

  const prompts = fs.readdirSync(path.join(ROOT, "prompts")).map((f) => [f, old(fs.readFileSync(path.join(ROOT, "prompts", f), "utf8"))]);
  expect(prompts.filter(([, left]) => left.length > 0)).toEqual([]);
  const told = { [t + ": hello"]: "You are a mon: an AI agent in Monhive", [t + ": lead"]: "Monhive, one of the user's mons (their AI agents in Monhive), started you", [t + ": work"]: "ld, a submon of Monhive (one of the user's mons, their AI agents in Monhive), started you" };
  for (const [asked, opening] of Object.entries(told)) {
    const body = JSON.stringify(await fake.body(asked));
    expect([asked, body.includes(opening), old(body)]).toEqual([asked, true, []]);
  }
});
