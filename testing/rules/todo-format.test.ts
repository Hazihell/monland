import { expect, test } from "bun:test";
import { brought_back, changed as reformed, dropped, format_said, formats_of, FRESH, made, recorded, rule_of, type Setup } from "../../addons/todo/format.ts";
import type { Item, Line } from "../../addons/todo/item.ts";
import { answered, changed, item_said, told, type GivenItem, type List } from "../../addons/todo/list.ts";
import { feature } from "../spec.ts";

const PICTURE = "/media/ann/0123456789abcdef.png";

const BUG = {
  name: "Bug", use: "Something that worked and doesn't now",
  parts: [{ name: "What goes wrong", says: "What was seen, and how often", picture: false }, { name: "Cause", says: "Why it happens", picture: false }, { name: "Fix", says: "What will be true after", picture: false }],
};

const whys = (run: () => unknown): string => {
  try {
    run();
    return "nothing refused";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
};

const spec_of = ({ items: [item] }: List) => item.spec ?? expect.unreachable();

function by(setup: Setup, who: "mon" | "user" = "mon") {
  return { who, now: 5, stored: (url: string) => url === PICTURE, when: setup.when, formats: formats_of(setup, "ann") };
}

function add(setup: Setup, spec: GivenItem["spec"]): List {
  return changed({ items: [], next: 1 }, { action: "add", items: [{ text: "Sign in", spec }] }, by(setup));
}

function update(list: List, setup: Setup, x: GivenItem): List {
  return changed(list, { action: "update", items: [{ id: 1, ...x }] }, by(setup));
}

function yes(list: List): List {
  const spec = spec_of(list);
  return answered(list, "ann", { item: 1, id: spec.$ === "asked" ? spec.id : spec.asks[0].id, yes: true }, 9).list;
}

const bug = made(FRESH, BUG, 1).setup;

test("a mon reads when to write a spec and which formats it has, in each of the user's three settings", () => {
  const formats = " Be ambitious in it, and if another app they use does it already, look first at how. It follows the one of these formats that fits the task, as id|used for|parts:\nfeature|A new feature, or a big change to one|How it works, Architecture, Design";
  const rule = (when: Setup["when"]) => rule_of({ ...FRESH, when }, "ann");
  expect(FRESH.when).toBe("every");
  expect(rule("every")).toBe("Before you build a new feature, or a big change to one, write the user a spec on an item of your todo list and wait for their yes: until then don't build it, nor have a submon build it. Fixes and small changes go on without one, and \"just build it\" from the user skips it for that one task." + formats);
  expect(rule("ask")).toBe("Write the user a spec, on an item of your todo list, only when they ask for one, and wait for their yes: until then don't build it, nor have a submon build it." + formats);
  expect(rule("never")).toBe("");
});

test("a format for some mons is told to those alone, and only they write with it", () => {
  const { setup } = made(FRESH, { ...BUG, mons: ["bo"] }, 1);
  expect(rule_of(setup, "bo")).toContain("\nbug|Something that worked and doesn't now|What goes wrong, Cause, Fix");
  expect(rule_of(setup, "ann")).not.toContain("bug|");
  expect(whys(() => add(setup, { format: "bug", parts: [] }))).toBe("You have no format bug: there is feature.");
});

test("a spec has its format's parts in the format's order, its lines numbered through them, with the pictures, the reason a part doesn't apply and the builder's notes", () => {
  const list = add(FRESH, { format: "feature", builder: "Mind the *cache*.\n", not: "speed", parts: [
    { name: "Design", none: "It has no screen." },
    { name: "Architecture", lines: ["One server."], pictures: [{ name: "Who calls whom", url: PICTURE }] },
    { name: "How it works", lines: ["It opens.", "It closes."] },
  ] });
  expect(item_said(told(list.items)[0])).toBe(`1|waiting|Sign in (spec: 0 of 3 done)
spec, in the format Feature, waiting for the user's yes, as line|text:
How it works:
1|It opens.
2|It closes.
Architecture:
picture: Who calls whom ${PICTURE}
3|One server.
Design:
doesn't apply: It has no screen.
not part of it: speed
for the builder:
Mind the *cache*.`);
});

test("a spec that lacks a part, a part's lines or a picture its format asks for is refused, saying what it lacks", () => {
  const how = { name: "How it works", lines: ["It opens."] };
  const drawn = (name: string) => ({ name, lines: ["One."], pictures: [{ name: "It", url: PICTURE }] });
  const refused = (...parts: object[]) => whys(() => add(FRESH, { format: "feature", parts: parts as [] }));
  expect(refused(how, drawn("Design"))).toBe("A spec has every part of its format, and this one lacks Architecture. A part that doesn't apply says why, in none.");
  expect(refused(how)).toContain("lacks Architecture, Design.");
  expect(refused(how, drawn("Architecture"), { name: "Design" })).toBe("The part Design needs its lines, or none: why it doesn't apply.");
  expect(refused(how, drawn("Architecture"), { name: "Design", none: " \u200b " })).toBe("The part Design needs its lines, or none: why it doesn't apply.");
  expect(refused(how, drawn("Architecture"), { name: "Design", lines: ["Blue."] })).toBe("The part Design needs a picture, or none: why it doesn't apply.");
  expect(refused(how, drawn("Architecture"), { ...drawn("Design"), none: "No screen." })).toBe("The part Design has either lines and pictures, or none, which says why it doesn't apply.");
  expect(refused(how, drawn("Architecture"), { name: "Design", lines: ["Blue."], pictures: [{ name: "It", url: "/media/ann/ffffffffffffffff.png" }] })).toBe("A part's picture is the /media/ link of an image in the media store: /media/ann/ffffffffffffffff.png isn't.");
  expect(refused(how, how, drawn("Architecture"), drawn("Design"))).toBe("The part How it works is there twice.");
  expect(refused(how, drawn("Architecture"), drawn("Design"), drawn("Price"))).toBe("The format Feature has no part Price: it has How it works, Architecture, Design.");
  expect(refused(...["How it works", "Architecture", "Design"].map((name) => ({ name, none: "No." })))).toBe("A spec has 1 to 60 lines.");
  expect(refused(how, drawn("Architecture"), drawn("Design"))).toBe("nothing refused");
});

test("with specs set to never a new one is refused, and one from before goes on: written anew, approved, changed and checked", () => {
  const never: Setup = { ...FRESH, when: "never" };
  expect(whys(() => add(never, feature(["It opens."])))).toBe("The user turned specs off, in the todo's settings: go on without one.");
  const old = yes(update(add(FRESH, feature(["It opens."])), never, { spec: feature(["It opens wide."]) }));
  const now = update(old, never, { results: [{ line: 1, result: "done", proof: "It did." }], asks: [{ line: 1, text: "It opens.", why: "Shorter." }] });
  expect(spec_of(yes(now)).lines).toEqual([{ n: 1, part: 0, text: "It opens." }]);
});

test("a waiting spec whose parts came in another order is written anew in its own format, whatever became of that", () => {
  const given = { format: "bug", parts: ["Fix", "What goes wrong", "Cause"].map((name) => ({ name, lines: [name + "."] })) };
  const later = reformed(bug, "bug", { parts: [...BUG.parts, { name: "Price", says: "What it costs", picture: false }] }, 7);
  for (const setup of [later, dropped(bug, "bug")]) {
    expect(spec_of(update(add(bug, given), setup, { spec: given })).format?.parts.map((p) => p.name)).toEqual(["What goes wrong", "Cause", "Fix"]);
  }
  const turned = reformed(bug, "bug", { parts: [BUG.parts[2], BUG.parts[0], BUG.parts[1]] }, 7);
  expect(spec_of(update(add(bug, { ...given, parts: given.parts.toReversed() }), turned, { spec: given })).format?.parts.map((p) => p.name)).toEqual(["Fix", "What goes wrong", "Cause"]);
});

test("a line added to a part that didn't apply can be taken out again", () => {
  const list = yes(add(bug, { format: "bug", parts: [{ name: "What goes wrong", lines: ["It is empty."] }, { name: "Cause", none: "Not known." }, { name: "Fix", none: "Not yet." }] }));
  const more = yes(update(list, bug, { asks: [{ part: "Cause", text: "A page number.", why: "Found." }] }));
  const back = yes(update(more, bug, { asks: [{ line: 2, text: null, why: "Wrong." }] }));
  expect(spec_of(back).lines.map((l) => l.text)).toEqual(["It is empty."]);
  expect(item_said(told(back.items)[0])).toContain("Cause:\ndoesn't apply: Not known.");
});

test("with many long formats a mon is told their ids alone, so a full list still fits in what it may be told", () => {
  let setup = FRESH;
  for (let k = 0; k < 29; k++) {
    setup = made(setup, { name: "Format " + k, use: "u".repeat(300), parts: Array.from({ length: 12 }, (_, n) => ({ name: "p".repeat(37) + n, says: "s", picture: false })) }, 1).setup;
  }
  const rule = rule_of(setup, "ann");
  expect(rule).toContain("fits the task (todo__formats tells what each is for): feature, format-0, format-1,");
  expect(rule.length).toBeLessThan(6000);
});

test("a spec keeps the format it was written with, as it is changed, removed or approved, and one written anew may follow either", () => {
  const written = add(bug, { format: "bug", parts: ["What goes wrong", "Cause", "Fix"].map((name) => ({ name, lines: [name + "."] })) });
  const later = reformed(bug, "bug", { name: "Defect", parts: [BUG.parts[2], { name: "Price", says: "What it costs", picture: false }] }, 7);
  const names = (list: List) => [spec_of(list).format?.name, ...spec_of(list).format?.parts.map((p) => p.name) ?? []];
  const parts = ["What goes wrong", "Cause", "Fix"].map((name) => ({ name, lines: [name + " again."] }));
  for (const setup of [later, dropped(bug, "bug")]) {
    expect(names(update(written, setup, { state: "doing" }))).toEqual(["Bug", "What goes wrong", "Cause", "Fix"]);
    expect(names(yes(update(written, setup, { spec: { format: "bug", parts } })))).toEqual(["Bug", "What goes wrong", "Cause", "Fix"]);
  }
  expect(names(update(written, later, { spec: { format: "bug", parts: [{ name: "Fix", lines: ["a"] }, { name: "Price", none: "Free." }] } }))).toEqual(["Defect", "Fix", "Price"]);
});

test("a line added after the yes goes to the part it is for, one taken out comes back there in the version before, and a part keeps a line", () => {
  const given = { format: "bug", parts: [{ name: "What goes wrong", lines: ["It is empty.", "Every time."] }, { name: "Cause", none: "Not known." }, { name: "Fix", lines: ["It is full."] }] };
  const list = yes(add(bug, given));
  expect(whys(() => update(list, bug, { asks: [{ text: "On a phone too.", why: "Seen." }] }))).toBe("A new line says which part it is for: What goes wrong, Cause, Fix.");
  expect(whys(() => update(list, bug, { asks: [{ line: 3, text: null, why: "No." }] }))).toBe("The part Fix keeps at least one line.");
  const both = update(list, bug, { asks: [{ part: "Cause", text: "An old page number.", why: "Found." }, { line: 1, text: null, why: "No." }] });
  const now = item_said(told(yes(yes(both)).items)[0]);
  expect(now).toContain("What goes wrong:\n2|unchecked|Every time.\nCause:\n4|unchecked|An old page number.\nFix:\n3|unchecked|It is full.");
  expect(spec_of(yes(yes(both)))).toMatchObject({ past: [{ n: 4, part: 1, was: null }, { n: 1, part: 0, was: "It is empty.", now: null }] });
});

test("a format's versions are kept, any of them comes back, the shipped one's original too, and what was there stays among them", () => {
  const texts = (setup: Setup, id: string) => {
    const { now, past } = recorded(setup, id);
    return [now, ...past.toReversed()].map((v) => v.n + " " + v.format.use);
  };
  let setup = reformed(FRESH, "feature", { use: "Two." }, 2);
  setup = reformed(setup, "feature", { use: "Three." }, 3);
  expect(texts(setup, "feature")).toEqual(["3 Three.", "2 Two.", "1 A new feature, or a big change to one"]);
  setup = brought_back(setup, "feature", undefined, 4);
  expect(texts(setup, "feature")).toEqual(["4 Two.", "3 Three.", "2 Two.", "1 A new feature, or a big change to one"]);
  setup = brought_back(setup, "feature", 0, 5);
  expect(texts(setup, "feature").slice(0, 2)).toEqual(["5 A new feature, or a big change to one", "4 Two."]);
  expect(format_said(recorded(setup, "feature"))).toStartWith("feature: Feature, version 5, the original\nused for: A new feature, or a big change to one\nfor: all mons\nparts:\n- How it works: What the user sees and does, step by step\n- Architecture (needs a picture): What runs where, and why\n");
  expect(format_said(recorded(setup, "feature"), 3)).toBe("feature: Feature, version 3\nused for: Three.\nfor: all mons\nparts:\n- How it works: What the user sees and does, step by step\n- Architecture (needs a picture): What runs where, and why\n- Design (needs a picture): The real screens, on a phone and on a desktop");
  expect(reformed(setup, "feature", { name: "Feature" }, 6)).toBe(setup);
  expect(whys(() => brought_back(bug, "bug", undefined, 6))).toBe("Bug has no version before this one.");
  expect(whys(() => brought_back(bug, "bug", 0, 6))).toBe("Bug has no original: it is the user's own.");
  expect(whys(() => brought_back(setup, "feature", 9, 6))).toBe("Feature has no version 9.");
});

test("a format that lacks something, or takes another's name, is refused with why", () => {
  const refused = (more: object) => whys(() => made(bug, { ...BUG, name: "Other", ...more }, 1));
  expect(refused({ name: " " })).toBe("A format needs a name, of at most 40 characters.");
  expect(refused({ name: "bUG" })).toBe("There is a format bUG already.");
  expect(refused({ use: "" })).toBe("A format says what it's used for, in at most 300 characters.");
  expect(refused({ mons: [] })).toBe("A format is for all mons, or for at least one.");
  expect(refused({ parts: [] })).toBe("A format has 1 to 12 parts.");
  expect(refused({ parts: [{ name: "Cause", says: " ", picture: false }] })).toBe("The part Cause says what goes in it, in at most 300 characters.");
  expect(refused({ parts: [BUG.parts[0], { ...BUG.parts[1], name: "what goes wrong" }] })).toBe("Two parts are named what goes wrong.");
  expect(whys(() => dropped(bug, "feature"))).toBe("This format comes with the addon, so it stays: you can change it.");
  expect(whys(() => reformed(bug, "bugs", {}, 1))).toBe("There is no format bugs: there is feature, bug.");
});

test("each format has an id of its own for good, from its name, whatever letters that has", () => {
  let setup = FRESH;
  const ids = ["New", "Décision", "決定", "決める", "Bug", "Bug!"].map((name) => {
    const now = made(setup, { ...BUG, name }, 1);
    setup = now.setup;
    return now.id;
  });
  expect(ids).toEqual(["new-2", "decision", "format", "format-2", "bug", "bug-2"]);
  expect(recorded(reformed(setup, "bug", { name: "Fault" }, 2), "bug").now.format.name).toBe("Fault");
});

const LINES = [{ n: 1, text: "Open works.", result: { is: "done", proof: "It did.", at: 30 } }, { n: 3, text: "Close  works,\u00a0too.", result: { is: "missing", proof: "No.", picture: PICTURE, at: 31 } }];

test("a spec from before there were formats reads word for word as it did, stays approved, and its lines go on changing by a yes", () => {
  const items = [{ id: 1, text: "Sign in", stage: { state: "doing" }, topic: null, spec: { $: "approved", at: 10, lines: LINES, not: "speed", asks: [{ id: "a", since: 40, why: "Shorter.", n: 1, now: "It opens." }, { id: "b", since: 41, why: "Left out.", n: null, now: "Back too." }], past: [{ at: 20, n: 2, was: "Two.", now: null }] } }] as Item[];
  expect(item_said(told(items)[0])).toBe(`1|waiting|Sign in (spec: 1 of 2 done)
spec, approved by the user, as line|result|text:
1|done|Open works.
  proof: It did.
  asked of the user, no yes yet: It opens. (why: Shorter.)
3|missing|Close  works,\u00a0too.
  proof: No. ${PICTURE}
new line
  asked of the user, no yes yet: Back too. (why: Left out.)
not part of it: speed`);
  const now = yes(yes({ items, next: 2 }));
  expect(spec_of(now)).toEqual({ $: "approved", at: 10, lines: [{ n: 1, text: "It opens." }, LINES[1], { n: 4, text: "Back too." }] as Line[], not: "speed", asks: [], past: [{ at: 20, n: 2, was: "Two.", now: null }, { at: 9, n: 1, was: "Open works.", now: "It opens." }, { at: 9, n: 4, was: null, now: "Back too." }] });
  expect(whys(() => update(now, FRESH, { asks: [1, 3, 4].map((line) => ({ line, text: null, why: "No." })) }))).toBe("A spec keeps at least one line.");
});
