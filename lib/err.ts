import type { z } from "zod";

export function err_why(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function err_stack(err: unknown): string {
  return err instanceof Error ? err.stack ?? String(err) : String(err);
}

export function err_code(err: unknown): string | undefined {
  return err instanceof Error && "code" in err && typeof err.code === "string" ? err.code : undefined;
}

// what is wrong with a value a schema refused, by its fields, never what
// they hold (it may be a secret)
export function misread(error: z.ZodError): string {
  return error.issues.map(({ path, message }) => (path.length === 0 ? "" : path.join(".") + ": ") + message).join("; ");
}
