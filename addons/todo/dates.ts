export function day(at: number): string {
  const year = new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" } as const;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", ...year });
}

export function clock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

export function minute(at: number): string {
  return day(at) + ", " + clock(at);
}

function near(at: number): "Today" | "Yesterday" | null {
  const then = new Date(at).toDateString();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return then === new Date().toDateString() ? "Today" : then === yesterday.toDateString() ? "Yesterday" : null;
}

export function near_day(at: number): string {
  return near(at) ?? day(at);
}

export function before(at: number): string {
  return "before " + (near(at)?.toLowerCase() ?? day(at));
}

export function near_minute(at: number): string {
  return (near(at)?.toLowerCase() ?? day(at)) + ", " + clock(at);
}
