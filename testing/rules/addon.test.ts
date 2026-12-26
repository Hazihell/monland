import { expect, test } from "bun:test";
import { from_addon, manifest_read } from "../../protocol/addon.ts";

const LEAST = { protocol: 1, id: "a", name: "A", about: "It does a.", main: "main.ts" };

function read(more: object): ReturnType<typeof manifest_read> {
  return manifest_read(JSON.stringify({ ...LEAST, ...more }));
}

test("a manifest's tools and settings get the defaults left out", () => {
  expect(read({ tools: [{ name: "t", info: "T.", input: {} }] })).toEqual({ ...LEAST, tools: [{ name: "t", info: "T.", input: {}, rerun: false, timeout: 600 }], commands: [], settings: [] } as never);
});

test("a manifest is refused by the first thing wrong for its author: another protocol before what else it says, else each field and why", () => {
  expect(read({ protocol: 3, parts: [] })).toBe("it speaks addon protocol 3 and this Monland speaks 1: update Monland");
  expect(read({ tools: [{ name: "t", info: "T.", input: {}, ask: "send" }] })).toBe('its addon.json is wrong: tools.0: Unrecognized key: "ask"');
  expect(read({ tools: [{ name: "t", info: "T.", input: {}, asks: "money", rerun: true }] })).toBe("its addon.json is wrong: tools.0: a tool that asks can't rerun: a yes is for one run");
  expect(read({ tools: [{ name: "t", info: "T.", input: {} }], commands: [{ name: "t", info: "T.", input: {} }] })).toBe("its addon.json is wrong: a command has the name of a tool or of another command");
  expect(read({ id: "../a" })).toBe("its addon.json is wrong: id: an id is 1 to 30 lowercase letters, digits and dashes, a letter first");
  expect(read({ settings: [{ $: "toggle", key: "a", label: "A" }, { $: "text", key: "a", label: "B" }] })).toBe("its addon.json is wrong: settings: two settings have one key");
  expect(read({ settings: [{ $: "choice", key: "a", label: "A", options: ["x"], def: "y" }] })).toBe("its addon.json is wrong: settings.0: def is none of its options");
  for (const main of ["../x.ts", "/x.ts", "a/../../x.ts", "./x.ts"]) {
    expect(read({ main })).toBe("its addon.json is wrong: main: main is a file's path inside the addon");
  }
});

test("a line's message comes without fields this side doesn't know, and a line that is none has why, and the id it meant", () => {
  expect(from_addon('{"$":"uncard","id":"1","card":"c","newer":true}')).toEqual({ $: "uncard", id: "1", card: "c" });
  expect(from_addon('{"$":"uncard","id":"1"}')).toMatchObject({ $: "refused", id: "1" });
  for (const [exit, $] of [[3, "result"], [10, "result"], [99, "result"], [1, "refused"], [100, "refused"]]) {
    expect([exit, from_addon(JSON.stringify({ $: "result", id: "1", out: { text: "", fail: true, exit } })).$ as string]).toEqual([exit, $]);
  }
  expect(from_addon("starting…")).toEqual({ $: "refused", id: null, why: "no JSON: stdout is for messages, one a line; write a log to stderr" });
});
