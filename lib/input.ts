import { z } from "zod";

const MENDS = 8;

export function input_parse<S extends z.ZodObject>(name: string, schema: S, given: Record<string, unknown>, exact = false): z.infer<S> | string {
  const input = structuredClone(given);
  for (let pass = 0; ; pass++) {
    const got = schema.safeParse(input);
    if (got.success) {
      return got.data;
    }
    if (pass === MENDS || !got.error.issues.map((issue) => mend(input, issue, exact)).includes(true)) {
      return name + " didn't run: its input doesn't match its schema.\n" + z.prettifyError(got.error);
    }
  }
}

function mend(input: Record<string, unknown>, issue: z.core.$ZodIssue, exact: boolean): boolean {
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

function at(x: unknown, key: PropertyKey): unknown {
  return typeof x === "object" && x !== null ? Reflect.get(x, key) : undefined;
}
