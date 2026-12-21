import type { Vendor } from "./pick.ts";

export function clock(at: number, now = Date.now()): string {
  const day = new Date(at).toDateString() === new Date(now).toDateString() ? {} : { weekday: "short", day: "numeric", month: "short" } as const;
  return new Date(at).toLocaleString(undefined, { ...day, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

// the one usage-limit note: the parked wait's row, a call ended by one
// (off in core/model/limit.ts)
export function limit_note(vendor: Vendor, does: string, until: number | null): string {
  return "Usage limit on " + vendor + ", " + (until === null ? "reset time unknown" : does + " at " + clock(until));
}
