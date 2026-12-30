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

// "at 09:10" today, "27 Dec" before
export function near_time(at: number): string {
  return near(at) === "Today" ? "at " + clock(at) : day(at);
}

// "14:05" today, "yesterday, 18:40", "Friday, 16:12" in the last week
export function near_since(at: number): string {
  const week = Date.now() - at < 6 * 864e5;
  return near(at) === "Today" ? clock(at) : near(at) === null && week ? new Date(at).toLocaleDateString(undefined, { weekday: "long" }) + ", " + clock(at) : near_minute(at);
}

export function lasted(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60e3));
  const hours = Math.floor(minutes / 60);
  return minutes === 0 ? "< 1 min" : hours === 0 ? minutes + " min" : hours + " h" + (minutes % 60 === 0 ? "" : " " + (minutes % 60) + " min");
}

export function near_minute(at: number): string {
  return (near(at)?.toLowerCase() ?? day(at)) + ", " + clock(at);
}
