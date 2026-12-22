import * as fs from "node:fs";
import type { z } from "zod";
import type { Listed } from "../../lib/pick.ts";

// which models a provider has on the accounts of one kind. account: the
// one a mon runs on, whose Claude account is claude ("": personal); stamp:
// another once its CLI or its sign-in is, null while signed out; label
// and id: a model's name here from its vendor's id, and back; alias: a
// family as its vendor takes it in a model's place, null where it doesn't
export type Listing = {
  account  : (claude: string) => string;
  accounts : () => string[];
  stamp    : (account: string) => string | null;
  list     : (account: string, signal: AbortSignal) => Promise<Listed>;
  label    : (id: string) => string;
  id       : (label: string) => string;
  alias    : (family: string) => string | null;
};

export namespace Listing {

  // hashed, as it's kept on disk
  export function stamp(...parts: unknown[]): string {
    return Bun.hash(JSON.stringify(parts)).toString(36);
  }

  // a program as installed now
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
