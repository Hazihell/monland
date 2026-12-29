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

test("a command's line says its title, and one without a title its text from after the `cd`s it starts with, the whole command kept for the opened line", () => {
  const command = "cd ~/reeds && bun test";
  const titled = call_parse("shell " + JSON.stringify({ device: "box", name: "Run the tests", command }));
  expect([titled.run, titled.head, titled.device, call_gist(titled)]).toEqual([{ title: "Run the tests", text: "bun test" }, command, "box", "Run the tests"]);
  expect(call_parse("shell {\"device\": \"box\", \"name\": \"Run the te").run?.title).toBe("Run the te");
  const lines = {
    "cd ~/reeds && bun test": "bun test",
    "cd ~/reeds; bun test": "bun test",
    "cd ~/reeds\nbun test\nbun run lint": "bun test",
    "cd \"/tmp/old mill\" &&\n  cd 'the pond' ; cd a\\ b && ls": "ls",
    "cd $(git rev-parse --show-toplevel) && cd $HOME/x && ls": "ls",
    "ls && cd ~/reeds && ls": "ls && cd ~/reeds && ls",
    "cd ~/reeds || exit 1; ls": "cd ~/reeds || exit 1; ls",
    "cdrecord x; ls": "cdrecord x; ls",
    "cd ~/reeds": "cd ~/reeds",
    "cd ~/reeds && cd pond;": "cd ~/reeds && cd pond;",
    "\"a b\" \"c\"": "\"a b\" \"c\"",
  };
  expect(Object.fromEntries(Object.keys(lines).map((text) => [text, call_gist(call_parse("mcp__monland__shell " + JSON.stringify({ command: text, name: " " })))]))).toEqual(lines);
});

test("a command run with a model's own tool reads by its description or without its `cd`s, and a connector's tool as any other", () => {
  const own = call_parse("Bash " + JSON.stringify({ command: "cd ~/reeds && ls -a", description: "List the reeds" }));
  expect([own.run?.title, call_gist(own), own.blocks[0].x]).toEqual(["List the reeds", "List the reeds", "cd ~/reeds && ls -a"]);
  expect(call_gist(call_parse("exec_command " + JSON.stringify({ command: "cd ~/reeds && ls -a" })))).toBe("ls -a");
  expect(call_gist(call_parse("mcp__mill__turn " + JSON.stringify({ command: "start", description: "the wheel" })))).toBe("the wheel");
  expect(call_parse("mcp__mill__turn " + JSON.stringify({ command: "start", description: "the wheel" })).run).toBeUndefined();
});
