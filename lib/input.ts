import { z } from "zod";

type Issue = z.core.$ZodIssue;

const MENDS = 8;

export function input_parse<S extends z.ZodObject>(name: string, schema: S, given: Record<string, unknown>, exact = false): z.infer<S> | string {
  const input = structuredClone(given);
  const sent = schema.safeParse(input, { reportInput: true });
  for (let pass = 0, got = sent; ; pass++, got = schema.safeParse(input, { reportInput: true })) {
    if (got.success) {
      return got.data;
    }
    if (pass === MENDS || !got.error.issues.map((issue) => mend(input, issue, exact)).includes(true)) {
      const told = new Set(got.error.issues.map((issue) => as_sent(issue, sent.error?.issues ?? [])));
      return name + " didn't run: its input doesn't match its schema.\n" + z.prettifyError(new z.ZodError([...told]));
    }
  }
}

function mend(input: Record<string, unknown>, issue: Issue, exact: boolean): boolean {
  const key = issue.path.at(-1);
  const holder = issue.path.slice(0, -1).reduce<unknown>(at, input);
  if (key === undefined || typeof holder !== "object" || holder === null) {
    return false;
  }
  const value = at(holder, key);
  const expected = issue.code === "invalid_type" ? issue.expected : null;
  if (value === null) {
    return Reflect.deleteProperty(holder, key);
  }
  if (expected === "number" && typeof value === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(value)) {
    return Reflect.set(holder, key, Number(value));
  }
  if (expected === "string" && typeof value === "number" && !exact) {
    return Reflect.set(holder, key, String(value));
  }
  if (expected === "boolean" && (value === "true" || value === "false") && !exact) {
    return Reflect.set(holder, key, value === "true");
  }
  if (expected === "array" && value !== undefined) {
    return Reflect.set(holder, key, [value]);
  }
  return false;
}

function as_sent(issue: Issue, sent: Issue[]): Issue {
  const under = (s: Issue) => s.path.every((key, k) => issue.path[k] === key);
  const null_dropped = (s: Issue) => under(s) && s.path.length === issue.path.length;
  const put_in_list = (s: Issue) => under(s) && s.input === issue.input;
  return sent.find(issue.input === undefined ? null_dropped : put_in_list) ?? issue;
}

function at(x: unknown, key: PropertyKey): unknown {
  return typeof x === "object" && x !== null ? Reflect.get(x, key) : undefined;
}
