import type { Api } from "../../protocol/app.ts";
import { get } from "../../lib/json.ts";

type Ask = { query?: Record<string, string>; init?: RequestInit };

// error: why, in the server's words, when it answered with them
export type Got<T> = { ok: true; data: T } | { ok: false; status: number | null; error: string | null };

export async function api<R extends keyof Api>(route: R, ...[ask]: R extends `${string}:id${string}` ? [Ask & { id: string }] : [Ask?]): Promise<Got<Api[R]>> {
  const { id = "", query = {}, init }: Ask & { id?: string } = ask ?? {};
  const q = new URLSearchParams(query).toString();
  const res = await fetch(route.replace(":id", encodeURIComponent(id)) + (q === "" ? "" : "?" + q), init).catch(() => null);
  const data: unknown = await res?.json().catch(() => undefined);
  if (res?.ok === true && data !== undefined) {
    return { ok: true, data: data as Api[R] };
  }
  const error = get(data, "error");
  return { ok: false, status: res?.status ?? null, error: typeof error === "string" ? error : null };
}
