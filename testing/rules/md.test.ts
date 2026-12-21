import { expect, test } from "bun:test";
import { md_spans } from "../../lib/md.ts";

test("a stored file's bare path is a link to it, its sentence's full stop left out; in code, in a link's label or glued to a word it stays text", () => {
  const path = "/media/juniper/0123456789abcdef.html";
  expect(md_spans("The plan: " + path + ".")).toEqual([{ $: "Text", x: "The plan: " }, { $: "Link", x: [{ $: "Text", x: path }], k: path, t: "" }, { $: "Text", x: "." }]);
  expect(md_spans("`" + path + "`")).toEqual([{ $: "Code", x: path }]);
  expect(md_spans("[the plan " + path + "](https://example.com)")).toEqual([{ $: "Link", x: [{ $: "Text", x: "the plan " + path }], k: "https://example.com", t: "" }]);
  expect(md_spans("see" + path)).toEqual([{ $: "Text", x: "see" + path }]);
  expect(md_spans("/media/juniper/0123456789abcdef.html/more")).toEqual([{ $: "Text", x: "/media/juniper/0123456789abcdef.html/more" }]);
});
