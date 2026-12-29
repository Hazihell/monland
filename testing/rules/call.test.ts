import { expect, test } from "bun:test";
import { call_gist, call_parse } from "../../lib/call.ts";

test("a submon call reads in one line as what it does to whom: a start as its first task's brief, under the names it starts", () => {
  const start = call_parse("mcp__monland__submon " + JSON.stringify({ action: "start", tasks: [{ task: "Build the parser.\nThen test it.", name: "builder", memory: false }, { task: "Review it.", name: "reviewer" }] }));
  expect([start.name, start.head, call_gist(start)]).toEqual(["submon", "start builder, reviewer", "Build the parser."]);
  const send = call_parse("submon " + JSON.stringify({ action: "send", name: "builder", text: "Go on.", request: "r-1" }));
  expect([send.head, call_gist(send)]).toEqual(["send builder", "Go on."]);
  expect(call_gist(call_parse("submon " + JSON.stringify({ action: "stop", name: "builder", why: "done" })))).toBe("stop builder \"done\"");
});

test("a call of an addon's reads in one line as what it does to what: each record of a list by its first field and the others by name, what is too long for the line below", () => {
  const read = (input: object) => call_parse("mcp__monland__birds__log " + JSON.stringify(input));
  const add = read({ action: "add", birds: [{ name: "Grey heron", place: "The old mill pond" }, { name: "Kingfisher", rare: true }] });
  expect([add.name, call_gist(add)]).toEqual(["birds: log", "add Grey heron place \"The old mill pond\" · Kingfisher rare true"]);
  expect(call_gist(read({ action: "update", birds: [{ id: 1, state: "seen" }, { id: 2, place: "" }] }))).toBe("update 1 state seen · 2 place \"\"");
  expect(call_gist(read({ action: "move", id: 3, to: 1 }))).toBe("move 3 1");
  expect(call_gist(read({ action: "remove", ids: [4, 5] }))).toBe("remove 4, 5");
  const more = read({ action: "update", birds: [{ id: 4, seen: [{ at: "dawn" }], note: "It fished.\nThen it left." }] });
  expect(more.head).toBe("update 4 seen (1) note");
  expect(more.blocks).toEqual([{ $: "Code", k: "birds", x: "id 4, seen [{\"at\":\"dawn\"}], note It fished.\nThen it left." }]);
});
