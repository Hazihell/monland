import { expect, test } from "bun:test";
import { from_addon, manifest_read } from "../../protocol/addon.ts";

const LEAST = { protocol: 1, id: "a", name: "A", about: "It does a.", main: "main.ts" };

function read(more: object): ReturnType<typeof manifest_read> {
  return manifest_read(JSON.stringify({ ...LEAST, ...more }));
}

test("a manifest's tools and settings get the defaults left out", () => {
  expect(read({ tools: [{ name: "t", info: "T.", input: {} }] })).toEqual({ ...LEAST, tools: [{ name: "t", info: "T.", input: {}, who: ["mon", "submon"], always: false, rerun: false, timeout: 600 }], commands: [], settings: [], replaces: [] } as never);
});

test("a manifest is refused by the first thing wrong for its author: another protocol before what else it says, else each field and why", () => {
  expect(read({ protocol: 3, parts: [] })).toBe("it speaks addon protocol 3 and this Monland speaks 1: update Monland");
  expect(read({ tools: [{ name: "t", info: "T.", input: {}, ask: "send" }] })).toBe('its addon.json is wrong: tools.0: Unrecognized key: "ask"');
  expect(read({ tools: [{ name: "t", info: "T.", input: {}, asks: "money", rerun: true }] })).toBe("its addon.json is wrong: tools.0: a tool that asks can't rerun: a yes is for one run");
  expect(read({ tools: [{ name: "t", info: "T.", input: {} }], commands: [{ name: "t", info: "T.", input: {} }] })).toBe("its addon.json is wrong: two of its tools, commands and app calls have one name");
  expect(read({ id: "../a" })).toBe("its addon.json is wrong: id: an id is 1 to 30 lowercase letters, digits and dashes, a letter first");
  expect(read({ settings: [{ $: "toggle", key: "a", label: "A" }, { $: "text", key: "a", label: "B" }] })).toBe("its addon.json is wrong: settings: two settings have one key");
  expect(read({ settings: [{ $: "choice", key: "a", label: "A", options: ["x"], def: "y" }] })).toBe("its addon.json is wrong: settings.0: def is none of its options");
  for (const main of ["../x.ts", "/x.ts", "a/../../x.ts", "./x.ts"]) {
    expect(read({ main })).toBe("its addon.json is wrong: main: main is a file's path inside the addon");
  }
});

test("a manifest's app says that it is experimental, which places it has and which calls it makes, and is refused when it doesn't", () => {
  const app = { experimental: true, file: "app.tsx", places: ["menu", "page"], calls: [{ name: "now", info: "N.", input: {} }] };
  expect(read({ app })).toMatchObject({ app: { places: ["menu", "page"], calls: [{ name: "now", rerun: false }] } });
  const refused: Array<[object, string]> = [
    [{ experimental: undefined }, "app.experimental: the places in the app may still change: say so with \"experimental\": true"],
    [{ places: ["header"] }, "app.places.0: Invalid option: expected one of \"menu\"|\"page\"|\"head\"|\"lead\"|\"foot\"|\"beside\"|\"panel\"|\"submon\"|\"card\"|\"settings\"|\"settings-head\"|\"settings-foot\""],
    [{ places: ["menu", "menu"] }, "app.places: a place is there twice"],
    [{ file: "../app.tsx" }, "app.file: file is a file's path inside the addon"],
    [{ window: true }, "app: Unrecognized key: \"window\""],
    [{ address: "memory" }, "app.address: Monland has a page at memory itself"],
    [{ address: "birds/all" }, "app.address: an address is 1 to 30 lowercase letters, digits and dashes, a letter first"],
    [{ address: "birds", places: ["menu"] }, "app: an address, needs, a head, a lead, a foot, a beside and a card are of its page: name page in its places too"],
    [{ places: ["menu", "settings-foot"] }, "app: a settings-head and a settings-foot are of its settings screen: name settings in its places too"],
    [{ calls: [{ name: "keep", info: "K.", input: {}, press: true, rerun: true }] }, "app.calls.0: a call for the user's press can't rerun: a press is for one run"],
  ];
  refused.forEach(([more, why]) => expect(read({ app: { ...app, ...more } })).toBe("its addon.json is wrong: " + why));
  expect(read({ app, tools: [{ name: "now", info: "N.", input: {} }] })).toBe("its addon.json is wrong: two of its tools, commands and app calls have one name");
  expect(read({ app, main: undefined })).toBe("its addon.json is wrong: its tools, commands, app calls and starts need a main, the file whose process answers them");
});

test("a wait's path stays inside its addon's page, and its options need one", () => {
  const waits = (more: object) => from_addon(JSON.stringify({ $: "put", id: "1", mon: "m", waits: [{ key: "a", text: "Look", ...more }] }));
  for (const path of ["", "/3", "/a/b?all=1#5", "/caf%C3%A9"]) {
    expect(waits({ path })).toMatchObject({ $: "put", waits: [{ path }] });
  }
  for (const path of ["/../memory", "/..", "/3/%2E%2e/%2e./memory", "3", "/a\nb", "/%", "/%zz"]) {
    expect(waits({ path })).toMatchObject({ $: "refused" });
  }
  expect(waits({ options: ["Yes"] })).toMatchObject({ $: "refused" });
});

test("a manifest's starts names a field of the submon tool, not required unless it says so, and is refused with no main or an id that is such a field already", () => {
  const starts = { info: "What it is for.", input: { type: "object" } };
  expect(read({ starts })).toMatchObject({ starts: { required: false } });
  expect(read({ starts: { ...starts, required: true } })).toMatchObject({ starts: { required: true } });
  expect(read({ starts, main: undefined })).toBe("its addon.json is wrong: its tools, commands, app calls and starts need a main, the file whose process answers them");
  expect(read({ starts, id: "repo" })).toBe("its addon.json is wrong: starts can't be used by an addon of this id: the submon tool has a field of that name itself");
});

test("a check has a call for Done and one for Not right and none of a question's fields, and only a check has a link to look at: a web address or a page of the app's", () => {
  const got = (more: object) => from_addon(JSON.stringify({ $: "put", id: "1", mon: "m", waits: [{ key: "a", text: "Look", path: "", ...more }] })).$;
  const check = { check: true, done: "seen", answered: "wrong" };
  const look = (url: string) => ({ ...check, look: { name: "Open it", url } });
  for (const fine of [check, look("https://example.com/a?b=1#c"), look("http://127.0.0.1:3000"), look("/m/a/notes/3"), { answered: "wrong" }]) {
    expect([fine, got(fine)]).toEqual([fine, "put"]);
  }
  for (const wrong of [{ ...check, done: undefined }, { ...check, answered: undefined }, { ...check, options: ["Yes"] }, { ...check, needs: "You" }, { ...check, open: "Open" }, { ...look("https://example.com"), check: undefined }, look("javascript:alert(1)"), look("//example.com"), look("/\\example.com"), look("example.com"), look("https://a b")]) {
    expect([wrong, got(wrong)]).toEqual([wrong, "refused"]);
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
