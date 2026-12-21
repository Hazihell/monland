import { expect, test } from "bun:test";
import { z } from "zod";
import { input_parse } from "../../lib/input.ts";

const INPUT = z.object({
  n     : z.int().optional(),
  paths : z.array(z.string()).optional(),
  until : z.string().optional(),
  state : z.enum(["open", "done"]).optional(),
  all   : z.boolean().optional(),
  items : z.array(z.object({ id: z.int(), note: z.string().optional() })).optional(),
});

test("a tool's input written with other JSON types than its schema's is read as meant: a number as text and text as a number, \"true\" and \"false\" as booleans, one item for a list, null as not given, at any depth", () => {
  expect(input_parse("t", INPUT, { n: " 5 ", paths: "a.txt", until: 20990101, state: null, all: "false", items: [{ id: "2", note: null }] })).toEqual({ n: 5, paths: ["a.txt"], until: "20990101", all: false, items: [{ id: 2 }] });
  expect(input_parse("t", INPUT, { paths: [7], all: "true" })).toEqual({ paths: ["7"], all: true });
});

test("an exact tool's text and booleans are read only as sent, its numbers and nulls as for any tool", () => {
  expect(input_parse("t", INPUT, { n: "5", state: null }, true)).toEqual({ n: 5 });
  expect(input_parse("t", INPUT, { until: 7, all: "true" }, true)).toBe("t didn't run: its input doesn't match its schema.\n✖ Invalid input: expected string, received number\n  → at until\n✖ Invalid input: expected boolean, received string\n  → at all");
});

test("a tool's input that can't be read as meant fails naming the field, with what it expected and what was sent there", () => {
  expect(input_parse("t", INPUT, { n: "five", until: true, all: "yes", items: [{ id: "2.5" }] })).toBe("t didn't run: its input doesn't match its schema.\n✖ Invalid input: expected number, received string\n  → at n\n✖ Invalid input: expected string, received boolean\n  → at until\n✖ Invalid input: expected boolean, received string\n  → at all\n✖ Invalid input: expected int, received number\n  → at items[0].id");
  expect(input_parse("t", INPUT, { items: [{ id: null }] })).toBe("t didn't run: its input doesn't match its schema.\n✖ Invalid input: expected number, received null\n  → at items[0].id");
  expect(input_parse("t", z.object({ ids: z.array(z.int()) }), { ids: "1,2" })).toBe("t didn't run: its input doesn't match its schema.\n✖ Invalid input: expected array, received string\n  → at ids");
  expect(input_parse("t", INPUT, { items: { id: "x" } })).toBe("t didn't run: its input doesn't match its schema.\n✖ Invalid input: expected number, received string\n  → at items[0].id");
});

test("a tool's input its schema would wrap in a list without end is refused", () => {
  const nest: z.ZodType = z.array(z.lazy(() => nest));
  expect(input_parse("t", z.object({ a: nest }), { a: 1 })).toStartWith("t didn't run: its input doesn't match its schema.\n");
});
