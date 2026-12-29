import { expect, test } from "bun:test";
import { chip_of } from "../../lib/chip.ts";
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
