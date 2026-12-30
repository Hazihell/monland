import { expect, test } from "bun:test";
import { chip_char, chip_of, chips_cut, chips_md, chips_read } from "../../lib/chip.ts";
import { md_spans } from "../../lib/md.ts";

const chips = (text: string) => md_spans(text).map(chip_of).filter((chip) => chip !== null);

test("each thing in a message is a chip at its place, by the shape of its link", () => {
  expect(chips("Cut off here ![shot_1.png](/media/juniper/0123456789abcdef.png), as in [plan [v2].pdf](/media/juniper/0123456789abcdef.pdf) and [Todo 12: Refunds for a stay](/m/juniper/todo#12). Ask [@Fern Moss](/m/fern) or [review-2](/m/juniper/s/0a1b2c3d), then run [/review-page](/skill/review-page)")).toEqual([
    { $: "picture", label: "shot_1.png", to: "/media/juniper/0123456789abcdef.png" },
    { $: "file", label: "plan [v2].pdf", to: "/media/juniper/0123456789abcdef.pdf" },
    { $: "link", label: "Todo 12: Refunds for a stay", to: "/m/juniper/todo#12" },
    { $: "mon", label: "Fern Moss", to: "/m/fern" },
    { $: "submon", label: "review-2", to: "/m/juniper/s/0a1b2c3d" },
    { $: "skill", label: "review-page", to: "/skill/review-page" },
  ]);
});

test("a stored file or a picture without a name goes by its file's", () => {
  expect(chips("![](/media/juniper/0123456789abcdef.png) /media/juniper/0123456789abcdef.pdf")).toEqual([
    { $: "picture", label: "0123456789abcdef.png", to: "/media/juniper/0123456789abcdef.png" },
    { $: "file", label: "0123456789abcdef.pdf", to: "/media/juniper/0123456789abcdef.pdf" },
  ]);
});

test.each([
  "https://example.com/m/fern",
  "[@Fern](https://example.com/m/fern)",
  "![a heron](https://example.com/heron.png)",
  "[the picture](/media/juniper/0123456789abcdef.png)",
  "[ask Fern](/m/fern)",
  "[the run that failed](/m/juniper/s/0a1b2c3d)",
  "[how it goes](/skill/review-page)",
  "[/other](/skill/review-page)",
  "[see ![shot.png](/media/juniper/0123456789abcdef.png) there](/m/juniper/todo#1)",
  "[Settings](/settings)",
  "[@Fern](/m/fern \"my mon\")",
  "@fern /review-page /m/fern /skill/review-page fern@example.com",
  "`[@Fern](/m/fern)`",
  "![walk.mp4](/media/juniper/0123456789abcdef.mp4)",
  "![song.mp3](/media/juniper/0123456789abcdef.mp3)",
  "![page.html](/media/juniper/0123456789abcdef.html)",
])("%s stays as it was typed", (text) => {
  expect(chips(text)).toEqual([]);
});

const PICTURE = { $: "picture" as const, label: "shot.png", to: "/media/juniper/0123456789abcdef.png" };
const ITEM = { $: "link" as const, label: "Todo 12: Refunds", to: "/m/juniper/todo#12" };

test("a chip in the text is one character, its number and its width in it, and the text goes with each thing's link at its place", () => {
  expect([chip_char(0, 1), chip_char(0, 10), chip_char(2, 64), chip_char(999, 64)]).toEqual(["\u{100000}", "\u{100009}", "\u{1000BF}", "\u{10F9FF}"]);
  const text = "cut off " + chip_char(0, 10) + ", as in" + chip_char(7, 56);
  expect(chips_cut(text)).toEqual([{ at: 0, text: "cut off ", id: null }, { at: 8, text: "\u{100009}", id: 0 }, { at: 10, text: ", as in", id: null }, { at: 17, text: "\u{1001F7}", id: 7 }]);
  expect(chips_md(text, { 0: PICTURE, 7: ITEM })).toBe("cut off ![shot.png](/media/juniper/0123456789abcdef.png), as in[Todo 12: Refunds](/m/juniper/todo#12)");
  expect(chips_md(text, { 7: ITEM })).toBe("cut off , as in[Todo 12: Refunds](/m/juniper/todo#12)");
});

test("each kind of link of Monland's own is read back as the chip that writes it, and any other text stays as it is", () => {
  const all = ["![shot.png](/media/juniper/0123456789abcdef.png)", "![walk.mp4](/media/juniper/0123456789abcdef.mp4)", "[plan [v2].pdf](/media/juniper/0123456789abcdef.pdf)", "[Todo 12: Refunds](/m/juniper/todo#12)", "[@Fern Moss](/m/fern)", "[review-2](/m/juniper/s/0a1b2c3d)", "[/review-page](/skill/review-page)"];
  const read = chips_read("see " + all.join(" "));
  expect(read.map((part) => (typeof part === "string" ? part : part.$))).toEqual(["see ", "picture", " ", "file", " ", "file", " ", "link", " ", "mon", " ", "submon", " ", "skill"]);
  expect(chips_md(read.map((part, id) => (typeof part === "string" ? part : chip_char(id, 1))).join(""), Object.fromEntries(read.entries().filter(([, part]) => typeof part !== "string")) as Record<number, typeof ITEM>)).toBe("see " + all.join(" "));
  for (const text of ["", "no link", "[*so*](/m/juniper/todo#1)", "[](/media/juniper/0123456789abcdef.pdf)", "[a](https://example.com) [b", "[@Fern](/m/fern \"my mon\")", "![", "a ] ( b"]) {
    expect(chips_read(text).join("")).toBe(text);
  }
});
