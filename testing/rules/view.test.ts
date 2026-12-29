import { afterEach, expect, setSystemTime, test } from "bun:test";
import { slash_find, view_act, view_adopt, view_body, view_copy, view_hear, view_new, view_switch, view_tail } from "../../ui/src/view.ts";
import type { AddonId } from "../../protocol/addon.ts";
import type { Server } from "../../protocol/app.ts";

// as the server lists them: by name, then by device
const ALL = [
  { name: "deploy-check", description: "Check a deploy.", device: "box" },
  { name: "prerelease", description: "Cut a prerelease.", device: "laptop" },
  { name: "release-notes", description: "Draft release notes.", device: "box" },
  { name: "review-pr", description: "Review on box.", device: "box" },
  { name: "review-pr", description: "Review on laptop.", device: "laptop" },
];

test("a / lists each skill once, the first device's, naming its device only when another has one of that name", () => {
  expect(slash_find(ALL, "/")).toEqual([
    { name: "deploy-check", description: "Check a deploy.", device: "" },
    { name: "prerelease", description: "Cut a prerelease.", device: "" },
    { name: "release-notes", description: "Draft release notes.", device: "" },
    { name: "review-pr", description: "Review on box.", device: "box" },
  ]);
});

test("what's typed after the / filters the names, those it starts first, in any case", () => {
  const names = (text: string) => slash_find(ALL, text).map((s) => s.name);
  expect(names("/re")).toEqual(["release-notes", "review-pr", "prerelease"]);
  expect(names("/RE")).toEqual(["release-notes", "review-pr", "prerelease"]);
  expect(names("/review-pr")).toEqual(["review-pr"]);
  expect(names("/zz")).toEqual([]);
});

test("the list is only for a / at the start, before a space", () => {
  expect(slash_find(ALL, "/re ")).toEqual([]);
  expect(slash_find(ALL, "/review-pr fix it")).toEqual([]);
  expect(slash_find(ALL, "a /re")).toEqual([]);
  expect(slash_find(ALL, "")).toEqual([]);
});

test("a /word sends only as a command or a skill's name: any other is refused, unsent", () => {
  const v = view_new("a");
  v.skills = [{ name: "deploy", description: "Deploy.", device: "box" }];
  expect(view_act(v, { $: "Send", text: "/deploy now" }).map((c) => c.$)).toEqual(["say"]);
  expect(view_act(v, { $: "Send", text: "/deplo now" })).toEqual([]);
  expect(v.notes).toEqual(["/deplo is no command or skill; nothing was sent."]);
});

test("a job's report reads as a tool line: its label lowercase, its device apart, its first line without its log's path, its time as a submon's, a non-zero exit failed", () => {
  const v = view_new("a");
  view_hear(v, view_copy(v, 0)[0]);
  view_hear(v, { $: "entry", id: 1, kind: "work", text: "[Job j1] box: exit 0 in 3 s, output in /home/u/.monland/scratch/jobs/j1.log\n\n```\nbuilt\n```" });
  view_hear(v, { $: "entry", id: 2, kind: "work", text: "[Job j2] laptop: no word on it: the device went away while it ran" });
  view_hear(v, { $: "entry", id: 3, kind: "work", text: "[Submon scout] done: ## Found it\n\nHerons." });
  view_hear(v, { $: "entry", id: 4, kind: "work", text: "[Job j3] box: exit 1 in 754 s, output in /home/u/.monland/scratch/jobs/j3.log" });
  expect(view_body(v).map((r) => (r.$ === "Msg" ? r.report : r.$))).toEqual([
    { kind: "job", name: "job j1", outcome: null, device: "box", gist: "exit 0 in 3s" },
    { kind: "job", name: "job j2", outcome: null, device: "laptop", gist: "no word on it: the device went away while it ran" },
    { kind: "submon", name: "scout", outcome: "done", device: "", gist: "Found it" },
    { kind: "job", name: "job j3", outcome: "failed", device: "box", gist: "exit 1 in 12m" },
  ]);
});

test("a submon stopped by the user reads as one sentence, in its line and opened", () => {
  const v = view_new("a");
  view_hear(v, view_copy(v, 0)[0]);
  view_hear(v, { $: "entry", id: 1, kind: "work", text: "[Submon orders] stopped: by the user. Its worktree and branch stay: send it a message to resume." });
  view_hear(v, { $: "entry", id: 2, kind: "work", text: "[Submon scout] stopped: its device went away." });
  expect(view_body(v).flatMap((r) => (r.$ === "Msg" ? [[r.report, r.body]] : []))).toEqual([
    [{ kind: "submon", name: "orders", outcome: null, device: "", gist: "Stopped by the user. Its worktree and branch stay: send it a message to resume." }, [{ $: "Para", x: [{ $: "Text", x: "Stopped by the user. Its worktree and branch stay: send it a message to resume." }] }]],
    [{ kind: "submon", name: "scout", outcome: "stopped", device: "", gist: "its device went away." }, [{ $: "Para", x: [{ $: "Text", x: "Its device went away." }] }]],
  ]);
});

test("an MCP server's switch asks for the other state than the server's, or than the one asked last while the server hasn't answered", () => {
  const v = view_new("a");
  v.mcp = [{ name: "github", on: true }, { name: "linear", on: false }];
  expect(view_act(v, { $: "McpSwitch", name: "github" })).toEqual([{ $: "mcp", name: "github", on: false }]);
  expect(view_act(v, { $: "McpSwitch", name: "linear" })).toEqual([{ $: "mcp", name: "linear", on: true }]);
  v.out.push({ msg: { id: "1", $: "mcp", name: "github", on: false }, ws: null, done: () => {}, said: "" });
  expect(view_act(v, { $: "McpSwitch", name: "github" })).toEqual([{ $: "mcp", name: "github", on: true }]);
});

test("a switch of an MCP server the chat doesn't have sends nothing and says which it has", () => {
  const v = view_new("a");
  v.mcp = [{ name: "github", on: true }, { name: "linear", on: false }];
  expect(view_act(v, { $: "McpSwitch", name: "jira" })).toEqual([]);
  v.mcp = [];
  expect(view_act(v, { $: "McpSwitch", name: "jira" })).toEqual([]);
  expect(v.notes).toEqual(["No MCP server jira; one of: github, linear.", "No MCP server jira; none is set up."]);
});

afterEach(() => {
  setSystemTime();
});

function working(thinking = true): ReturnType<typeof view_new> {
  const v = view_new("a");
  view_hear(v, view_copy(v, 0)[0]);
  view_hear(v, { $: "view", parts: [], turn: 1 });
  view_hear(v, { $: "entry", id: 1, kind: "user", text: "Go." });
  Object.assign(v, { busy: true, thinking });
  return v;
}

const minds = (v: ReturnType<typeof view_new>) => [...view_body(v), ...view_tail(v)].flatMap((r) => (r.$ === "Mind" ? [{ going: r.going, secs: r.secs, said: r.body.length > 0 }] : []));

test("thinking goes on until the model says or does something else, then says how long it took, as its reply streams and once both are whole", () => {
  const v = working();
  setSystemTime(new Date("2026-01-01T10:00:00Z"));
  view_hear(v, { $: "delta", kind: "mind", text: "" });
  expect(minds(v)).toEqual([{ going: true, secs: null, said: false }]);
  setSystemTime(new Date("2026-01-01T10:00:09Z"));
  view_hear(v, { $: "delta", kind: "mind", text: "Two trains." });
  expect(minds(v)).toEqual([{ going: true, secs: null, said: true }]);
  setSystemTime(new Date("2026-01-01T10:00:12Z"));
  view_hear(v, { $: "delta", kind: "reply", text: "The " });
  setSystemTime(new Date("2026-01-01T10:00:40Z"));
  view_hear(v, { $: "delta", kind: "reply", text: "early one." });
  expect(minds(v)).toEqual([{ going: false, secs: 12, said: true }]);
  view_hear(v, { $: "entry", kind: "mind", text: "Two trains." });
  view_hear(v, { $: "live", live: [] });
  view_hear(v, { $: "entry", id: 2, kind: "reply", text: "The early one." });
  expect(minds(v)).toEqual([{ going: false, secs: 12, said: true }]);
});

test("two thoughts of one answer keep their own times, though their entries come after the live part is gone", () => {
  const v = working();
  setSystemTime(new Date("2026-01-01T10:00:00Z"));
  view_hear(v, { $: "delta", kind: "mind", text: "One.", fresh: true });
  setSystemTime(new Date("2026-01-01T10:00:03Z"));
  view_hear(v, { $: "delta", kind: "mind", text: "Two.", fresh: true });
  setSystemTime(new Date("2026-01-01T10:01:10Z"));
  view_hear(v, { $: "entry", kind: "mind", text: "One." });
  view_hear(v, { $: "live", live: [] });
  view_hear(v, { $: "entry", kind: "mind", text: "Two." });
  expect(minds(v).map((m) => m.secs)).toEqual([3, 67]);
});

test("an entry takes its live part's place in one step: what streams in after it stays, a thought there with its time", () => {
  const v = working();
  const at = (time: string) => setSystemTime(new Date("2026-01-01T" + time + "Z"));
  const said = () => [...view_body(v), ...view_tail(v)].slice(1).map((r) => (r.$ === "Mind" ? "thought " + r.secs : r.$ === "Msg" ? r.text : r.$));
  at("10:00:00");
  view_hear(v, { $: "delta", kind: "mind", text: "One.", fresh: true });
  at("10:00:03");
  view_hear(v, { $: "delta", kind: "mind", text: "Two.", fresh: true });
  at("10:00:10");
  view_hear(v, { $: "delta", kind: "reply", text: "Both." });
  expect(said()).toEqual(["thought 3", "thought 7", "Both."]);
  view_hear(v, { $: "entry", kind: "mind", text: "One.", live: [{ kind: "mind", text: "Two." }, { kind: "reply", text: "Both." }] });
  expect(said()).toEqual(["thought 3", "thought 7", "Both."]);
  view_hear(v, { $: "entry", kind: "mind", text: "Two.", live: [{ kind: "reply", text: "Both." }] });
  expect(said()).toEqual(["thought 3", "thought 7", "Both."]);
  view_hear(v, { $: "entry", id: 2, kind: "reply", text: "Both.", live: [] });
  expect(said()).toEqual(["thought 3", "thought 7", "Both."]);
});

test("a thought's time is its own after one that ended with nothing kept: a stopped turn's, a wordless one, one asked again", () => {
  const at = (time: string) => setSystemTime(new Date("2026-01-01T" + time + "Z"));
  const stopped = working();
  at("10:00:00");
  view_hear(stopped, { $: "delta", kind: "mind", text: "Two", fresh: true });
  view_hear(stopped, { $: "live", live: [] });
  for (const busy of [false, true]) {
    view_hear(stopped, Object.assign(view_copy(stopped, 0)[0], { busy }));
  }
  at("10:20:00");
  view_hear(stopped, { $: "delta", kind: "mind", text: "Two trains.", fresh: true });
  at("10:20:05");
  view_hear(stopped, { $: "entry", kind: "mind", text: "Two trains." });
  view_hear(stopped, { $: "live", live: [] });

  const wordless = working();
  at("11:00:00");
  view_hear(wordless, { $: "delta", kind: "mind", text: "", fresh: true });
  at("11:00:40");
  view_hear(wordless, { $: "live", live: [] });
  view_hear(wordless, { $: "delta", kind: "mind", text: "Two trains.", fresh: true });
  at("11:00:45");
  view_hear(wordless, { $: "entry", kind: "mind", text: "Two trains." });
  view_hear(wordless, { $: "live", live: [] });

  const again = working();
  at("12:00:00");
  view_hear(again, { $: "delta", kind: "mind", text: "Two", fresh: true });
  at("12:00:40");
  view_hear(again, { $: "live", live: [] });
  view_hear(again, { $: "delta", kind: "mind", text: "Two trains.", fresh: true });
  at("12:00:45");
  view_hear(again, { $: "entry", kind: "mind", text: "Two trains." });
  view_hear(again, { $: "live", live: [] });

  expect([stopped, wordless, again].map((v) => minds(v).map((m) => m.secs))).toEqual([[5], [5], [5]]);
});

test("with thinking off, only that it goes on shows, until the model goes on with something else", () => {
  const v = working(false);
  view_hear(v, { $: "delta", kind: "mind", text: "Two trains." });
  expect(minds(v)).toEqual([{ going: true, secs: null, said: false }]);
  view_hear(v, { $: "entry", kind: "mind", text: "Two trains." });
  view_hear(v, { $: "live", live: [] });
  expect(minds(v)).toEqual([{ going: true, secs: null, said: false }]);
  view_hear(v, { $: "entry", id: 2, kind: "reply", text: "The early one." });
  view_hear(v, { $: "live", live: [] });
  Object.assign(v, { busy: false });
  expect(minds(v)).toEqual([]);
});

test("a notice that a busy service is asked again reads as a line of its own, with thinking on or off", () => {
  for (const thinking of [true, false]) {
    const v = working(thinking);
    view_hear(v, { $: "entry", kind: "note", text: "The AI service is busy: asking again in 4 s." });
    expect(view_body(v).slice(1)).toEqual([{ $: "Cap", text: "The AI service is busy: asking again in 4 s." }]);
  }
});

test("a turn over, its thoughts stay by their reply and its busy notices go", () => {
  const v = working();
  view_hear(v, { $: "entry", kind: "mind", text: "Two trains." });
  view_hear(v, { $: "entry", kind: "note", text: "The AI service is busy: asking again in 2 s." });
  view_hear(v, { $: "entry", id: 2, kind: "reply", text: "The early one." });
  view_hear(v, { $: "view", parts: v.parts, turn: 3 });
  expect(view_body(v).map((r) => r.$)).toEqual(["Msg", "Mind", "Msg"]);
});

test("the addons' places are there from a copy until the server says, and stay as another mon's chat is opened, whatever its copy had, over a link that dropped too", () => {
  const places = (src: string) => [{ addon: "lake" as AddonId, name: "Lake", places: ["menu" as const], address: null, src }];
  const copy = (mon: string, src: string) => view_copy(Object.assign(view_new(mon), { pieces: places(src) }), 0);
  // as a version from before the addons' places kept it
  const bare = (mon: string) => copy(mon, "").map((msg) => Object.fromEntries(Object.entries(msg).filter(([key]) => key !== "pieces")) as Server);
  const v = view_new("a");
  view_adopt(v, copy("a", "last seen"));
  expect(v.pieces).toEqual(places("last seen"));

  view_hear(v, copy("a", "said")[0]);
  const opened = (mon: string, kept: Server[]) => {
    view_switch(v, mon);
    view_adopt(v, kept);
    return v.pieces;
  };
  const up = [opened("b", copy("b", "older")), opened("c", bare("c"))];
  v.on = "";
  const dropped = [opened("d", copy("d", "older")), opened("e", bare("e"))];
  expect({ up, dropped }).toEqual({ up: [places("said"), places("said")], dropped: [places("said"), places("said")] });
});

test("a turn that waits for its connection says so under what it said so far, till it's back", () => {
  const v = working();
  const [state] = view_copy(v, 0);
  view_hear(v, { $: "delta", kind: "reply", text: "Half of" });
  const waits = { $: "Cap", text: "No connection to claude-sub, goes on by itself once it's back" };
  view_hear(v, { ...state, offline: "claude-sub" } as Server);
  expect(view_tail(v).at(-1)).toMatchObject(waits);
  expect(view_tail(v)).toHaveLength(2);
  view_hear(v, { ...state, offline: null } as Server);
  expect(view_tail(v)).not.toContainEqual(expect.objectContaining(waits));
});
