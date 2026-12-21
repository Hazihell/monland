import { expect, test } from "bun:test";
import { z } from "zod";
import { input_parse } from "../../lib/input.ts";

const INPUT = z.object({
  n     : z.int().optional(),
  paths : z.array(z.string()).optional(),
  until : z.string().optional(),
  state : z.enum(["open", "done"]).optional(),
  items : z.array(z.object({ id: z.int(), note: z.string().optional() })).optional(),
});

test("a tool's input written with other JSON types than its schema's is read as meant: a number as text, one item for a list, null as not given, at any depth", () => {
  expect(input_parse("t", INPUT, { n: " 5 ", paths: "a.txt", until: "2099-01-01", state: null, items: [{ id: "2", note: null }] })).toEqual({ n: 5, paths: ["a.txt"], until: "2099-01-01", items: [{ id: 2 }] });
});

test("a tool's input that can't be read as meant fails naming the field, with what it expected", () => {
  expect(input_parse("t", INPUT, { n: "five", until: 7, items: [{ id: "2.5" }] })).toBe("t didn't run: its input doesn't match its schema.\n✖ Invalid input: expected number, received string\n  → at n\n✖ Invalid input: expected string, received number\n  → at until\n✖ Invalid input: expected int, received number\n  → at items[0].id");
});

test("a tool's input its schema would wrap in a list without end is refused", () => {
  const nest: z.ZodType = z.array(z.lazy(() => nest));
  expect(input_parse("t", z.object({ a: nest }), { a: 1 })).toStartWith("t didn't run: its input doesn't match its schema.\n");
});
