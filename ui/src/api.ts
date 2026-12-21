import type { Api } from "../../protocol/app.ts";

type Ask = { query?: Record<string, string>; init?: RequestInit };

type Got<T> = { ok: true; data: T } | { ok: false; status: number | null };

export async function api<R extends keyof Api>(route: R, ...[ask]: R extends `${string}:id${string}` ? [Ask & { id: string }] : [Ask?]): Promise<Got<Api[R]>> {
  const { id = "", query = {}, init }: Ask & { id?: string } = ask ?? {};
  const q = new URLSearchParams(query).toString();
  const res = await fetch(route.replace(":id", encodeURIComponent(id)) + (q === "" ? "" : "?" + q), init).catch(() => null);
  const data: unknown = res?.ok === true ? await res.json().catch(() => undefined) : undefined;
  return res === null || data === undefined ? { ok: false, status: res?.status ?? null } : { ok: true, data: data as Api[R] };
}
