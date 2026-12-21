import { z } from "zod";

// a tool's input as its schema reads it, a field given as null taken as not
// given; else what is wrong with it, for the model to call it again
export function input_parse<S extends z.ZodObject>(name: string, schema: S, given: Record<string, unknown>): z.infer<S> | string {
  const got = schema.safeParse(Object.fromEntries(Object.entries(given).filter(([, v]) => v !== null)));
  return got.success ? got.data : name + " didn't run: its input doesn't match its schema.\n" + z.prettifyError(got.error);
}
