import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { chat, down, fake, tag, Monhive, until } from "../rig.ts";

afterAll(down);

// the chat's messages from the one that starts with first on, each its kind
// and first line
async function since(k: Monhive, first: string): Promise<string[][]> {
  const all = await chat(k);
  return all.slice(all.findIndex((m) => m.text.startsWith(first))).map((m) => [m.kind, m.text.split("\n")[0]]);
}

test.concurrent("a message's /name gives its turn the skill as the mon's own skill call would, logged after it; a user-only skill isn't listed to the mon, and an unknown /name is text", async () => {
  const k = await Monhive.up();
  const t = tag();
  const d = await k.device("box", {}, { ["sk-" + t]: "One for the model." });
  const own = path.join(d.home, ".agents", "skills", "own-" + t);
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, "SKILL.md"), "---\nname: own-" + t + "\ndescription: One for the user.\ndisable-model-invocation: true\n---\n\nOWN-BODY-" + t + "\n");
  await k.tell(t + ": hello");
  await until("its reply", async () => (await since(k, t + ": hello")).some(([kind]) => kind === "reply"));
  const listed = (await fake.last(t + ": hello")).map((m) => m.text).join("\n");
  expect(listed).toContain("- box: sk-" + t + ": One for the model.");
  expect(listed).not.toContain("own-" + t);

  await k.tell("/own-" + t + " draft them");
  await until("its reply", async () => (await since(k, "/own-" + t)).some(([kind]) => kind === "reply"));
  const turn = (await fake.last("/own-" + t)).at(-1)?.text ?? "";
  expect(turn).toContain("/own-" + t + " draft them\n\nIts /name called your skill tool for you, as if you had: skill {\"device\":\"box\",\"name\":\"own-" + t + "\"}, which gave:\n\nSkill own-" + t + ", in " + fs.realpathSync(own) + " (its other files are there):\n\n---\nname: own-" + t);
  expect(turn).toContain("OWN-BODY-" + t);
  expect(await since(k, "/own-" + t)).toEqual([["user", "/own-" + t + " draft them"], ["tool", "skill {\"device\":\"box\",\"name\":\"own-" + t + "\"}"], ["reply", "ok"]]);

  await k.tell("/nope-" + t + " as text");
  await until("its reply", async () => (await since(k, "/nope-" + t)).some(([kind]) => kind === "reply"));
  expect((await fake.last("/nope-" + t)).at(-1)?.text).toEndWith("/nope-" + t + " as text");
  expect(await since(k, "/nope-" + t)).toEqual([["user", "/nope-" + t + " as text"], ["reply", "ok"]]);
}, 60e3);
