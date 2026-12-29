export function day(at: number): string {
  const year = new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" } as const;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", ...year });
}

export function minute(at: number): string {
  return day(at) + ", " + new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}
