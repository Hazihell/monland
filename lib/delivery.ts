import type { MonId } from "./ids.ts";

// "[Tag name] body" (TAGS), or "[name]" from another mon: the sender is read
// back from the text, so a message stored before reads the same

// a message kept to deliver: its id makes it taken once; mon: whose chat it goes to
export type Delivery = { id: string; mon: MonId; text: string };

type Tagged = "job" | "timer" | "submon" | "script" | "addon";

export type Sender = Tagged | "mon";

export type Outcome = "done" | "failed" | "stopped" | "says";

const TAGS: Record<Tagged, string> = { job: "Job", timer: "Timer", submon: "Submon", script: "Script", addon: "Addon" };
// an addon's on messages stored while addons were extensions
const ADDON_BEFORE = "Extension ";

const READ = /^\[([^\]\n]+)\]\s*([\s\S]*?)\s*$/;

const OUTCOME = /^(done|failed|stopped|says): /;

export function delivery_text(kind: Sender, name: string, body: string): string {
  const tag = kind === "mon" ? "" : TAGS[kind] + " ";
  return "[" + tag + name + "]" + (kind === "timer" ? "\n" : " ") + body;
}

export type Read = { kind: Tagged | null; who: string; outcome: Outcome | null; text: string };

export function delivery_read(text: string): Read | null {
  const m = READ.exec(text);
  if (m === null) {
    return null;
  }
  const kind = m[1].startsWith(ADDON_BEFORE) ? "addon" : (Object.keys(TAGS) as Tagged[]).find((k) => m[1].startsWith(TAGS[k] + " ")) ?? null;
  const ended = kind === "submon" ? OUTCOME.exec(m[2]) : null;
  return { kind, who: m[1], outcome: (ended?.[1] as Outcome | undefined) ?? null, text: m[2].slice(ended?.[0].length ?? 0) };
}

// a job's wake, told as mon's job, in a chat other than mon's
export function delivery_relayed(text: string, mon: string): string {
  return text.replace("] ", "] " + mon + "'s job, ");
}
