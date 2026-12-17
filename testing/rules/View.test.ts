import { expect, test } from "bun:test";
import { slash_find, view_act, view_body, view_copy, view_hear, view_new } from "../../View.ts";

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

test("a job's report reads as a tool line: its label lowercase, its device apart, its first line without its log's path", () => {
  const v = view_new("a");
  view_hear(v, view_copy(v, 0)[0]);
  view_hear(v, { $: "entry", id: 1, kind: "work", text: "[Job j1] box: exit 0 in 3 s, output in /home/u/.montroop/scratch/jobs/j1.log\n\n```\nbuilt\n```" });
  view_hear(v, { $: "entry", id: 2, kind: "work", text: "[Job j2] laptop: no word on it: the device went away while it ran" });
  view_hear(v, { $: "entry", id: 3, kind: "work", text: "[Subagent scout] done: ## Found it\n\nHerons." });
  expect(view_body(v).map((r) => (r.$ === "Msg" ? r.report : r.$))).toEqual([
    { kind: "job", name: "job j1", outcome: null, device: "box", gist: "exit 0 in 3 s" },
    { kind: "job", name: "job j2", outcome: null, device: "laptop", gist: "no word on it: the device went away while it ran" },
    { kind: "subagent", name: "scout", outcome: "done", device: "", gist: "Found it" },
  ]);
});
