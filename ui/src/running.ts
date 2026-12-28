import { useCallback, useEffect, useState } from "react";
import { create } from "zustand";
import type { EndedRow, Reading, RunningPage, RunningRow } from "../../protocol/command.ts";
import { api, failure } from "./api.ts";
import { useMonland } from "./monland.ts";

const EVERY = 2000;

// nudge: asked again at once as it changes
export function usePoll(ask: () => Promise<void>, every: number | null, nudge?: unknown): void {
  useEffect(() => {
    let [over, asking] = [false, false];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = async () => {
      clearTimeout(timer);
      if (over || asking || document.visibilityState !== "visible") {
        return;
      }
      asking = true;
      await ask();
      asking = false;
      if (!over && every !== null) {
        timer = setTimeout(() => void go(), every);
      }
    };
    const again = () => void go();
    again();
    document.addEventListener("visibilitychange", again);
    return () => {
      over = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [ask, every, nudge]);
}

const useReading = create<{ now: Reading | null }>(() => ({ now: null }));
let asked = -Infinity;

async function read_computer(): Promise<void> {
  if (performance.now() - asked < EVERY / 2) {
    return;
  }
  asked = performance.now();
  const got = await api("/api/computer");
  useReading.setState({ now: got.ok ? got.data : null });
}

export function useComputer(): Reading | null {
  usePoll(read_computer, EVERY);
  return useReading((s) => s.now);
}

export type Row = (RunningRow | EndedRow) & { last?: string };

export function ran<T extends Row>(row: T): row is Extract<T, EndedRow> {
  return "at" in row;
}

export function ending({ how }: EndedRow): { said: string; bad: boolean } | null {
  switch (how.$) {
    case "exit":
      return how.code === 0 && how.signal === undefined ? null : { said: "Failed", bad: true };
    case "stopped":
      return { said: how.by === "owner" ? "You stopped it" : "Stopped", bad: false };
    case "cut":
      return { said: how.restart === true ? "Cut by a PC restart" : "Cut off", bad: true };
  }
}

type Held = { page: RunningPage | null; rows: Row[]; why: string | null };

// what each list last showed, drawn at once as it opens again
const SHOWN = new Map<string, RunningPage>();

// one that ends while the list is open stays where it is, so no row moves up
// under a finger
function kept(was: Row[], page: RunningPage): Row[] {
  const now = new Map<string, Row>([...page.ended, ...page.running].map((row) => [row.id, row]));
  const stay = was.flatMap((row): Row[] => {
    const its = now.get(row.id);
    return its === undefined ? [] : [{ last: row.last, ...its }];
  });
  return [...stay, ...page.running.filter((row) => !was.some((x) => x.id === row.id))].sort((a, b) => a.since - b.since);
}

// the commands of a mon, or of the whole team (null)
export function useRunning(mon: string | null): Held & { again: () => Promise<void> } {
  const key = mon ?? "";
  const [held, setHeld] = useState<Held & { asked: boolean }>(() => {
    const page = SHOWN.get(key) ?? null;
    return { page, rows: page?.running ?? [], why: null, asked: false };
  });
  const going = useMonland((s) => s.team.reduce((n, m) => n + (mon === null || m.id === mon ? m.going ?? 0 : 0), 0));
  const again = useCallback(async () => {
    const got = await api("/api/running", { query: { since: String(new Date().setHours(0, 0, 0, 0)), ...(mon === null ? {} : { mon }) } });
    if (!got.ok) {
      setHeld((was) => ({ ...was, why: failure(got) }));
      return;
    }
    SHOWN.set(key, got.data);
    setHeld((was) => ({ page: got.data, rows: was.asked ? kept(was.rows, got.data) : got.data.running, why: null, asked: true }));
  }, [key, mon]);
  usePoll(again, mon !== null && going === 0 ? null : EVERY, going);
  return { ...held, again };
}
