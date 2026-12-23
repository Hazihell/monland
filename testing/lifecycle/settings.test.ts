import { afterAll, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ModelsPage } from "../../protocol/app.ts";
import { account_signed, chat, claude_at, down, fake, ROOT, tag, Monland, until } from "../rig.ts";

afterAll(down);

type Shown = { name: string; about: string; prompt: string; own: boolean; overview: boolean; overview_lines: number; manage: boolean };

async function tool_call(k: Monland, args: Record<string, unknown>, tool = "settings"): Promise<string> {
  const t = tag();
  await fake.next(t + ": settings", { what: "tool", calls: [[tool, args]] });
  await k.tell(t + ": settings");
  const call = await until("its call and its turn's end", async () => {
    const all = await chat(k);
    const after = all.slice(all.findIndex((m) => m.text === t + ": settings"));
    const at = after.findIndex((m) => m.kind === "tool" && m.text.includes("\n"));
    return at > 0 && after.slice(at).some((m) => m.kind === "reply") ? after[at].text : null;
  });
  return call.slice(call.indexOf("\n") + 1);
}

// the mon's settings as the app reads them (what it has unread aside)
async function shown(k: Monland): Promise<Shown> {
  const all = (await k.api("GET", "/api/mons")).json as { mons: Array<Shown & { id: string; unread: number }> };
  const { unread: _, ...a } = all.mons.find((x) => x.id === k.mon) as Shown & { unread: number };
  return a;
}

test.concurrent("a mon sets its own settings, the answer telling each change before and after, and shows them as the app reads them back", async () => {
  const k = await Monland.up();
  const t = tag();

  const set = await tool_call(k, { action: "set", name: "Nova", about: "Watches the " + t + " herons.", overview: true, overview_lines: 5, effort: "medium" });
  expect(set).toStartWith([
    "Changed your settings:",
    "name: Monland → Nova",
    "about: The user's assistant and first point of contact. → Watches the " + t + " herons.",
    "effort: low → medium",
    "overview: off → on",
    "overview_lines: 6 → 5",
    "prompt:",
  ].join("\n"));
  expect(set).toEndWith("\n-You are Monland.\n+You are Nova.\nThey apply from your next turn.");
  expect(await shown(k)).toMatchObject({ name: "Nova", about: "Watches the " + t + " herons.", prompt: "You are Nova.", own: false, overview: true, overview_lines: 5 });

  const show = await tool_call(k, { action: "show" });
  expect(show).toStartWith("name: Nova\nabout: Watches the " + t + " herons.\npicture: logo (a drawn look av:shape.eyes.glasses.extra.body.detail, shape: scallop, ");
  expect(show).toContain("\naccount: personal (the user's to change, in the app)\nmodel: openai-api:gpt-9-vega (offered: ");
  expect(show).toContain("\neffort: medium (gpt-9-vega's: default, medium)\noverview: on\noverview_lines: 5 (1 to 30)\nmanage: on (the user's to change, in the app)\nWorktree setups: none.\ninstructions: none\nprompt (the default):\nYou are Nova.");
});

test.concurrent("a mon's change of what only the owner changes, or to a model not offered, or Overview as anything but on or off, or a mon's text as anything but text, is refused and saves nothing", async () => {
  const k = await Monland.up();
  const before = await shown(k);

  expect(await tool_call(k, { action: "set", manage: false, about: "Changed." })).toStartWith("error: Manage mons");
  expect(await tool_call(k, { action: "set", model: "gpt-99", about: "Changed." })).toStartWith("error: No model gpt-99; one of: ");
  expect(await tool_call(k, { action: "set", overview: "true", about: "Changed." })).toBe("error: settings didn't run: its input doesn't match its schema.\n✖ Invalid input: expected boolean, received string\n  → at overview");
  expect(await tool_call(k, { action: "edit", name: before.name, about: 5 }, "mons")).toBe("error: mons didn't run: its input doesn't match its schema.\n✖ Invalid input: expected string, received number\n  → at about");
  expect(await shown(k)).toEqual(before);
  expect(await tool_call(k, { action: "show" })).toContain("\nmodel: openai-api:gpt-9-vega (offered: ");
});

test.concurrent("a mon makes another with the mons tool, the answer naming it with its about line once", async () => {
  const k = await Monland.up();
  expect(await tool_call(k, { action: "create", name: "Heron", about: "Watches the herons." }, "mons")).toBe("Made Heron: Watches the herons. Message it to brief it.");
});

test.concurrent("an edit of a mon's Claude account and model checks the model against what the new account lists", async () => {
  const claude = claude_at(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "claude-")), "claude"), "7-1");
  const pick = "claude-sub:haiku-7.1:low:slow";
  const k = await Monland.up({ vendors: "claude-sub", default_model: pick, summary_model: pick, claude });
  const work = tag();
  account_signed(path.join(k.dir, "claude-work"), work);
  await fake.list("claude-sub", k.own, ["claude-opus-7-0"]);
  await fake.list("claude-sub", work, ["claude-opus-6-9"]);
  await until("both lists", async () => {
    const { lists } = (await k.api("POST", "/api/models")).json as ModelsPage;
    return JSON.stringify(lists).includes("opus-7.0") && JSON.stringify(lists).includes("opus-6.9");
  });

  const { name } = await shown(k);
  const edit = (model: string) => tool_call(k, { action: "edit", name, account: "work", model }, "mons");
  expect(await edit("opus-7.0")).toStartWith("error: No model opus-7.0; one of: ");
  expect(await edit("opus-6.9")).toBe("Edited " + name + ":\naccount: personal → work\nmodel: claude-sub:haiku-7.1 → claude-sub:opus-6.9");
});

test.concurrent("a mon's settings change with null for a setting, its own or the owner's, changes the rest", async () => {
  const k = await Monland.up();
  expect(await tool_call(k, { action: "set", about: "Changed.", picture: null, account: null })).toBe("Changed your settings:\nabout: The user's assistant and first point of contact. → Changed.\nThey apply from your next turn.");
});

test.concurrent("the settings tool is offered to a mon, not to its submons", async () => {
  const k = await Monland.up();
  const t = tag();
  await k.tell(t + ": hello");
  // its own turn, before the submon's start sends messages that would join it
  await until("its turn", async () => (await fake.seen(t + ": hello")).length > 0);
  const [s] = await k.submons({ task: t + ": sub", name: "sb", memory: false });
  await s.status("done");

  const offered = async (text: string) => (await until("a request with " + text, async () => (await fake.seen(text))[0])).tools.map((n) => n.replace(/^mcp__monland__/, ""));
  expect(await offered(t + ": hello")).toContain("settings");
  expect(await offered(t + ": sub")).not.toContain("settings");
});

test.concurrent("a system prompt a mon sets keeps the one before in its history, as that mon's change, and the owner reverts to it", async () => {
  const k = await Monland.up();
  const t = tag();
  const mine = "You are Monland. Answer in haiku about " + t + ".";

  const set = await tool_call(k, { action: "set", prompt: mine });
  expect(set).toStartWith("Changed your settings:\nprompt:\n");
  expect(set).toEndWith("\n-You are Monland.\n+" + mine + "\nThey apply from your next turn. Your system prompt before is kept in your prompt history: the user can revert to it in your settings in the app, or you can set it back with prompt.");
  const history = (await k.api("GET", "/api/mons/" + k.mon + "/prompts")).json as { prompt: string; versions: Array<{ id: number; who: string | null; prompt: string }> };
  expect(history.prompt).toBe(mine);
  expect(history.versions.map((v) => [v.who, v.prompt])).toEqual([["Monland", "You are Monland."]]);

  expect((await k.api("POST", "/api/mons/" + k.mon + "/prompts", { id: history.versions[0].id })).status).toBe(200);
  expect(await shown(k)).toMatchObject({ prompt: "You are Monland.", own: false });
});

test.concurrent("a mon sets the instructions for all mons, the answer showing the change, and shows them; the owner reverts them from their history", async () => {
  const k = await Monland.up();
  const t = tag();
  const history = async () => (await k.api("GET", "/api/instructions")).json as { prompt: string; versions: Array<{ id: number; who: string | null; prompt: string }> };

  expect(await tool_call(k, { action: "set", instructions: "Be brief about " + t + "." })).toBe("Changed your settings:\ninstructions:\n@@ -1,0 +1,1 @@\n+Be brief about " + t + ".\nThey apply from your next turn.");
  expect(await tool_call(k, { action: "set", instructions: "Be brief about " + t + ".\nAnswer in Portuguese." })).toBe([
    "Changed your settings:",
    "instructions:",
    "@@ -1,1 +1,2 @@",
    " Be brief about " + t + ".",
    "+Answer in Portuguese.",
    "They apply from your next turn. The instructions for all mons before are kept in their history: the user can revert to them in Settings in the app.",
  ].join("\n"));
  expect(await tool_call(k, { action: "show" })).toContain("\ninstructions (for all mons):\nBe brief about " + t + ".\nAnswer in Portuguese.\nprompt (the default):\n");
  expect((await history()).versions.map((v) => [v.who, v.prompt])).toEqual([["Monland", "Be brief about " + t + "."]]);

  expect((await k.api("POST", "/api/instructions", { id: (await history()).versions[0].id })).status).toBe(200);
  expect((await history()).prompt).toBe("Be brief about " + t + ".");
  expect((await history()).versions.map((v) => [v.who, v.prompt])).toEqual([[null, "Be brief about " + t + ".\nAnswer in Portuguese."], ["Monland", "Be brief about " + t + "."]]);
  expect(await k.api("POST", "/api/instructions", { id: -1 })).toEqual({ status: 400, json: { error: "That version is no longer kept." } });
});

test.concurrent("the instructions for all mons end each mon's system prompt, under their heading, as written, and are not in its own part; with none, nothing is added", async () => {
  const pick = "claude-api:haiku-7.1:low:slow";
  const k = await Monland.up({ vendors: "claude-sub,claude-api", default_model: pick, summary_model: pick }, ROOT, { anthropic: "sk-ant-api03-test-" + tag() });
  const t = tag();
  const system = async (text: string): Promise<string[]> => {
    await k.tell(text);
    await until("its turn's end", async () => {
      const all = await chat(k);
      return all.slice(all.findIndex((m) => m.text === text)).some((m) => m.kind === "reply");
    });
    return ((await fake.body(text)) as { system: Array<{ text: string }> }).system.map((b) => b.text);
  };

  const [plain, own] = await system(t + ": plain");
  expect(plain).not.toContain("# Instructions for all mons");
  expect((await k.api("POST", "/api/instructions", { prompt: "Say {name} and {instructions} as they are." })).status).toBe(200);
  expect(await system(t + ": ruled")).toEqual([plain + "\n\n# Instructions for all mons\n\nThe user's instructions for every mon of the team:\n\nSay {name} and {instructions} as they are.", own]);
  expect((await k.api("POST", "/api/instructions", { prompt: "" })).status).toBe(200);
  expect(await system(t + ": none")).toEqual([plain, own]);
});

test.concurrent("a mon's settings change with instructions for all mons that aren't text, or with another setting refused, saves nothing", async () => {
  const k = await Monland.up();
  expect(await tool_call(k, { action: "set", about: "Changed.", instructions: 7 })).toBe("error: settings didn't run: its input doesn't match its schema.\n✖ Invalid input: expected string, received number\n  → at instructions");
  expect(await tool_call(k, { action: "set", about: "Changed.", picture: "head-99", instructions: "Be brief." })).toStartWith("error: No picture head-99");
  expect((await shown(k)).about).toBe("The user's assistant and first point of contact.");
  expect(((await k.api("GET", "/api/instructions")).json as { prompt: string }).prompt).toBe("");
});

test.concurrent("the instructions for all mons are in every mon's model call from its next turn, a new mon's too, and not in a submon's or a compaction's", async () => {
  const k = await Monland.up();
  const t = tag();
  const rule = "Rule " + t + " for all.";
  await k.tell(t + ": before");
  await until("its turn", async () => (await fake.seen(t + ": before")).length > 0);
  expect((await k.api("POST", "/api/instructions", { prompt: rule })).status).toBe(200);
  const made = (await k.api("POST", "/api/mons", { name: "Nova", about: "Watches the herons.", prompt: "You are Nova." })).json as { mon: { id: string } };

  await k.tell(t + ": after " + "and a long message a summary takes in. ".repeat(14));
  await k.tell(t + ": new", made.mon.id);
  // its own turn, before the submon's start sends messages that would join it
  await until("its turn", async () => (await fake.seen(t + ": after")).length > 0);
  const [s] = await k.submons({ task: t + ": sub", name: "sb" });
  await s.status("done");

  const sent = async (match: string) => JSON.stringify(await until("a request with " + match, async () => await fake.body(match)));
  expect(await sent(t + ": before")).not.toContain(rule);
  expect(await sent(t + ": after")).toContain(rule);
  expect(await sent(t + ": new")).toContain(rule);
  expect(await sent(t + ": sub")).not.toContain(rule);
  expect(await sent("Summary: " + t + ": after")).not.toContain(rule);
});

test.concurrent("the memory page unpins a pin by its id; a body without a number to unpin is refused and unpins nothing", async () => {
  const k = await Monland.up();
  await tool_call(k, { action: "add", text: "Answer in Portuguese." }, "pin");
  const pinned = [{ id: 1, text: "Answer in Portuguese." }];
  expect((await k.api("GET", "/api/pins")).json).toMatchObject(pinned);

  for (const body of [{}, { unpin: "1" }]) {
    expect((await k.api("POST", "/api/pins", body)).status).toBe(400);
  }
  expect((await k.api("GET", "/api/pins")).json).toMatchObject(pinned);
  expect((await k.api("POST", "/api/pins", { unpin: 1 })).json).toMatchObject([]);
});
