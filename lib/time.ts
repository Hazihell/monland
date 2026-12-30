import type { Again } from "../protocol/model.ts";
import type { Vendor } from "./pick.ts";

export const DAY = 864e5;

export function midnight(): number {
  return new Date().setHours(0, 0, 0, 0);
}

export function next_midnight(): number {
  return new Date().setHours(24, 0, 0, 0);
}

// YYYY-MM-DD where this runs
export function day_here(): string {
  return new Date().toLocaleDateString("sv-SE");
}

export function day_utc(at: number | string): string {
  return new Date(at).toISOString().slice(0, 10);
}

export function minute_utc(at: number): string {
  return new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

// YYYY-MM-DD HH:MM:SS where this runs
export function second_here(at: string): string {
  return new Date(at).toLocaleString("sv-SE");
}

export function day_said(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function day_said_utc(at: number | string): string {
  return new Date(at).getUTCDate() + " " + new Date(at).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

export function short_day_said(at: number, now = Date.now()): string {
  return new Date(at).getFullYear() === new Date(now).getFullYear() ? new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : day_said(at);
}

export function moment_said(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function clock(at: number, now = Date.now()): string {
  const day = new Date(at).toDateString() === new Date(now).toDateString() ? {} : { weekday: "short", day: "numeric", month: "short" } as const;
  return new Date(at).toLocaleString(undefined, { ...day, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

export function past_said(at: number, now: number): string {
  const day = (t: number) => new Date(t).toDateString();
  const hour = clock(at, at);
  return day(at) === day(now) ? hour
    : day(at) === day(new Date(now).setDate(new Date(now).getDate() - 1)) ? "yesterday " + hour
    : new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" }) + ", " + hour;
}

export function again_said(again: Again, now = Date.now()): string {
  return again.until === null ? "once it's back" : again.limit ? "at " + clock(again.until, now) : "in " + Math.max(1, Math.ceil((again.until - now) / 60e3)) + " min";
}

// the one usage-limit note: the parked wait's row, a call ended by one
// (off in core/model/limit.ts)
export function limit_note(vendor: Vendor, does: string, until: number | null): string {
  return "Usage limit on " + vendor + ", " + (until === null ? "reset time unknown" : does + " at " + clock(until));
}

// when a usage limit resets, as the vendor tells it (ms since the epoch;
// null: not told, past, or too far for a timer): its retry-after
// (seconds or a date), else the latest of its ratelimit headers' resets
// (Anthropic's anthropic-ratelimit-*-reset, a date or epoch seconds;
// OpenAI's x-ratelimit-reset-*, a span like "6m0s")
export function limit_reset(res: Response | null, now: number): number | null {
  const UNIT: Record<string, number> = { h: 3600e3, m: 60e3, s: 1e3, ms: 1 };
  const at = (name: string, v: string): number =>
    name.startsWith("x-") ? now + [...v.matchAll(/([\d.]+)(ms|h|m|s)/g)].reduce((t, m) => t + Number(m[1]) * UNIT[m[2]], 0)
    : /^\d+(\.\d+)?$/.test(v.trim()) ? (name === "retry-after" ? now : 0) + Number(v) * 1e3
    : Date.parse(v);
  const ok = (t: number) => t > now && t - now < 2 ** 31;
  const told = [...(res?.headers ?? [])].filter(([name]) => /^(retry-after|anthropic-ratelimit-.+-reset|x-ratelimit-reset-.+)$/.test(name)).map(([name, v]) => [name, at(name, v)] as const).filter(([, t]) => ok(t));
  const after = told.find(([name]) => name === "retry-after");
  return after?.[1] ?? (told.length > 0 ? Math.max(...told.map(([, t]) => t)) : null);
}
