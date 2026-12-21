import { z } from "zod";

// a tool's input as its schema reads it, a field given as null (at any
// depth) taken as not given; else what is wrong with it, for the model to call it again
export function input_parse<S extends z.ZodObject>(name: string, schema: S, given: Record<string, unknown>): z.infer<S> | string {
  const got = schema.safeParse(unnull(given));
  return got.success ? got.data : name + " didn't run: its input doesn't match its schema.\n" + z.prettifyError(got.error);
}

function unnull(x: unknown): unknown {
  if (Array.isArray(x)) {
    return x.map(unnull);
  }
  return typeof x === "object" && x !== null ? Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null).map(([k, v]) => [k, unnull(v)])) : x;
}
