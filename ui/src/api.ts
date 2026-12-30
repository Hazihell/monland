import type { Api } from "../../protocol/app.ts";
import { get, str } from "../../lib/json.ts";

type Ask = { query?: Record<string, string>; init?: RequestInit };

export type Failed = { ok: false; status: number | null; error: string | null; refused: string | null };

const LONGEST_WAIT = 15e3;

export type Got<T> = { ok: true; data: T } | Failed;

export async function api<R extends keyof Api>(route: R, ...[ask]: R extends `${string}:id${string}` ? [Ask & { id: string }] : [Ask?]): Promise<Got<Api[R]>> {
  const { id = "", query = {}, init }: Ask & { id?: string } = ask ?? {};
  const q = new URLSearchParams(query).toString();
  const reads = init?.method === undefined || init.method === "GET";
  const signal = AbortSignal.any([init?.signal, reads ? AbortSignal.timeout(LONGEST_WAIT) : null].filter((s) => s != null));
  const res = await fetch(route.replace(":id", encodeURIComponent(id)) + (q === "" ? "" : "?" + q), { ...init, signal }).catch(() => null);
  const data: unknown = await res?.json().catch(() => undefined);
  if (res?.ok === true && data !== undefined) {
    return { ok: true, data: data as Api[R] };
  }
  return { ok: false, status: res?.status ?? null, error: str(get(data, "error")) ?? null, refused: str(get(data, "key")) ?? null };
}

export function posting(body: object): RequestInit {
  return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

export function failure({ status, error }: Failed): string {
  return error ?? (status === null ? "Can't reach the server." : "HTTP " + status);
}
