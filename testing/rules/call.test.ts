import { expect, test } from "bun:test";
import { call_gist, call_parse } from "../../lib/call.ts";

test("a submon call reads in one line as what it does to whom: a start as its first task's brief, under the names it starts", () => {
  const start = call_parse("mcp__monland__submon " + JSON.stringify({ action: "start", tasks: [{ task: "Build the parser.\nThen test it.", name: "builder", memory: false }, { task: "Review it.", name: "reviewer" }] }));
  expect([start.name, start.head, call_gist(start)]).toEqual(["submon", "start builder, reviewer", "Build the parser."]);
  const send = call_parse("submon " + JSON.stringify({ action: "send", name: "builder", text: "Go on.", request: "r-1" }));
  expect([send.head, call_gist(send)]).toEqual(["send builder", "Go on."]);
  expect(call_gist(call_parse("submon " + JSON.stringify({ action: "stop", name: "builder", why: "done" })))).toBe("stop builder \"done\"");
});

test("a todo call reads in one line as what it changes: the items added by their text, those updated by id with their new fields, a move, a removal", () => {
  const add = call_parse("mcp__monland__todo " + JSON.stringify({ action: "add", items: [{ text: "Cut the branch", topic: "release" }, { text: "Write the changelog" }] }));
  expect([add.name, call_gist(add)]).toEqual(["todo", "add Cut the branch · Write the changelog"]);
  expect(call_gist(call_parse("todo " + JSON.stringify({ action: "update", items: [{ id: 1, state: "done" }, { id: 2, state: "doing", text: "Write it", topic: "" }] })))).toBe("update 1 done, 2 doing \"Write it\" topic \"\"");
  expect(call_gist(call_parse("todo " + JSON.stringify({ action: "move", id: 3, to: 1 })))).toBe("move 3 to 1");
  expect(call_gist(call_parse("todo " + JSON.stringify({ action: "update", items: [{ id: 4, asks: [{ line: 1 }], results: [{ line: 1 }, { line: 2 }] }] })))).toBe("update 4 1 asked change 2 results");
  expect(call_gist(call_parse("todo " + JSON.stringify({ action: "remove", ids: [4, 5] })))).toBe("remove 4, 5");
});
