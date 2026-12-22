import * as fs from "node:fs";
import type { z } from "zod";
import type { Listed } from "../../lib/pick.ts";

// account: the one a mon runs on, whose Claude account is claude ("":
// personal); stamp: another once its CLI or its sign-in is, null while
// signed out; alias: a family as its vendor takes it in a model's place;
// light: the family summaries run on by default, null where its vendor names
// none; refused: whether a failure's text is its vendor's no to the model id
export type Listing = {
  account  : (claude: string) => string;
  accounts : () => string[];
  stamp    : (account: string) => string | null;
  list     : (account: string, signal: AbortSignal) => Promise<Listed>;
  label    : (id: string) => string;
  id       : (label: string) => string;
  alias    : (family: string) => string | null;
  light    : string | null;
  refused  : (why: string, id: string) => boolean;
};

export namespace Listing {

  export function stamp(...parts: unknown[]): string {
    return Bun.hash(JSON.stringify(parts)).toString(36);
  }

  export function program(bin: string): unknown[] {
    const file = fs.realpathSync(bin);
    const { mtimeMs, size } = fs.statSync(file);
    return [file, mtimeMs, size];
  }

  export async function get<T>(url: string, headers: Record<string, string>, schema: z.ZodType<T>, signal: AbortSignal): Promise<T> {
    const res = await fetch(url, { headers, signal });
    if (!res.ok) {
      throw new Error("HTTP " + res.status);
    }
    return schema.parse(await res.json());
  }

}
