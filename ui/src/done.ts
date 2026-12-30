import { create } from "zustand";
import { type Asking } from "../../lib/answers.ts";
import { api, failure, posting } from "./api.ts";
import type { Reply } from "../../protocol/app.ts";
import { mark, mark_drop, sent_name } from "./marks.ts";
import { note } from "./monland.ts";

type Step = "going" | "done" | "back";

// what this page's user pressed Done on, until it waits again
export const useDones = create<Partial<Record<string, Step>>>(() => ({}));

// what the user had marked on it, there again if they put it back
const MARKED = new Map<string, Reply>();

export function done_forget(name: string): void {
  useDones.setState({ [name]: undefined });
  MARKED.delete(name);
}

export async function done(mon: string, w: Asking): Promise<void> {
  const name = sent_name(mon, w);
  useDones.setState({ [name]: "going" });
  const got = w.$ === "own" ? await api("/api/mons/:id/waits", { id: mon, init: posting({ done: w.key }) })
    : await api("/api/addons/:id/call", { id: w.addon, init: posting({ mon, name: w.done, input: { key: w.key }, pressed: true, stamp: w.stamp }) });
  got.ok || note(failure(got));
  const over = got.ok && !("waits" in got.data && got.data.waits === true);
  useDones.setState({ [name]: over ? "done" : undefined });
  const had = over ? mark_drop(mon, w) : undefined;
  had === undefined ? MARKED.delete(name) : MARKED.set(name, had);
}

export async function put_back(mon: string, w: Extract<Asking, { $: "put" }>): Promise<void> {
  const name = sent_name(mon, w);
  const had = MARKED.get(name);
  useDones.setState({ [name]: "back" });
  const got = await api("/api/addons/:id/call", { id: w.addon, init: posting({ mon, name: w.undone, input: { key: w.key }, pressed: true }) });
  if (!got.ok) {
    note(failure(got));
    useDones.setState({ [name]: "done" });
    return;
  }
  had !== undefined && mark(mon, w, had);
}
