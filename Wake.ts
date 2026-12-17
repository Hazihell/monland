// "[Tag name] body" from a job, timer, subagent or script, "[name]" from
// another agent: the sender is read back from the text, so a message stored
// before reads the same

// one to deliver: its id makes it taken once; agent: whose chat it goes to
export type Wake = { id: string; agent: string; text: string };

type Tagged = "job" | "timer" | "subagent" | "script";

export type Sender = Tagged | "agent";

export type Outcome = "done" | "failed" | "stopped" | "says";

const TAGS: Record<Tagged, string> = { job: "Job", timer: "Timer", subagent: "Subagent", script: "Script" };

const READ = /^\[([^\]\n]+)\]\s*([\s\S]*?)\s*$/;

const OUTCOME = /^(done|failed|stopped|says): /;

export function wake_text(kind: Sender, name: string, body: string): string {
  const tag = kind === "agent" ? "" : TAGS[kind] + " ";
  return "[" + tag + name + "]" + (kind === "timer" ? "\n" : " ") + body;
}

// who: what the brackets hold; kind: null for an agent's; outcome: a
// subagent's, the word its text starts with, taken off the text
export type Read = { kind: Tagged | null; who: string; outcome: Outcome | null; text: string };

export function wake_read(text: string): Read | null {
  const m = READ.exec(text);
  if (m === null) {
    return null;
  }
  const kind = (Object.keys(TAGS) as Tagged[]).find((k) => m[1].startsWith(TAGS[k] + " ")) ?? null;
  const ended = kind === "subagent" ? OUTCOME.exec(m[2]) : null;
  return { kind, who: m[1], outcome: (ended?.[1] as Outcome | undefined) ?? null, text: m[2].slice(ended?.[0].length ?? 0) };
}

// a job's wake, told as agent's job, in a chat other than agent's
export function wake_relayed(text: string, agent: string): string {
  return text.replace("] ", "] " + agent + "'s job, ");
}
