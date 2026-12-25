import { hide } from "./secrets.ts";
import type { MonId } from "./tabs.ts";
import { request } from "./wire.ts";

const NAMES = new Set<string>();

const named = (origin: string, user: string): string => ("password for " + origin + " " + user).trim().slice(0, 200);

export namespace Passwords {

  export function known(names: string[]): void {
    NAMES.clear();
    names.forEach((name) => NAMES.add(name));
  }

  export function users(origin: string): string[] {
    const site = named(origin, "");
    return [...NAMES].filter((name) => name === site || name.startsWith(site + " ")).map((name) => name.slice(site.length + 1));
  }

  export function safe(origin: string): boolean {
    return /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
  }

  export async function save(origin: string, user: string, value: string): Promise<string | null> {
    const { ok, why } = await request({ $: "save", name: named(origin, user), value, guarded: true });
    ok && NAMES.add(named(origin, user));
    return ok ? null : why ?? "";
  }

  export async function read(origin: string, user: string, mon: MonId, call: string): Promise<{ value: string } | string> {
    const { value, why } = await request({ $: "read", name: named(origin, user), mon, call, why: "To sign in." });
    if (value === undefined) {
      return why ?? "";
    }
    hide(value, true);
    return { value };
  }

}
