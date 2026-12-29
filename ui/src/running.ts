import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { DAY, midnight } from "../../lib/time.ts";
import type { EndedAsk, EndedPage, EndedRow, Reading, RunningPage, RunningRow } from "../../protocol/command.ts";
import { api, failure, type Got } from "./api.ts";
import { useMonland } from "./monland.ts";

const EVERY = 2000;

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

// bad: it was cut off, and not long ago
export function ending({ how, at }: EndedRow, now: number): { said: string; bad: boolean } | null {
  switch (how.$) {
    case "exit":
      return how.signal !== undefined ? { said: "Killed (" + how.signal + ")", bad: false } : how.code === 0 ? null : { said: "Exit code " + how.code, bad: false };
    case "stopped":
      return { said: how.by === "owner" ? "You stopped it" : "Stopped", bad: false };
    case "cut":
      return { said: how.restart === true ? "Cut by a PC restart" : "Cut off", bad: now - at < DAY };
  }
}

export async function ended(ask: EndedAsk): Promise<Got<EndedPage>> {
  return await api("/api/ended", { query: { ask: JSON.stringify(ask) } });
}

// came: the first answer since the user came to the page
type Held = { page: RunningPage | null; came: RunningPage | null; rows: Row[]; why: string | null };

const SHOWN = new Map<string, RunningPage>();

// how often an end that isn't there yet is asked for: it can come later than the list without its command
const ASKED = 5;

function kept(was: Row[], page: RunningPage, ends: Row[], lost: Set<string>): Row[] {
  const now = new Map<string, Row>([...ends, ...page.running].map((row) => [row.id, row]));
  const stay = was.flatMap((row): Row[] => {
    const its = now.get(row.id);
    return its !== undefined ? [{ last: row.last, ...its }] : lost.has(row.id) ? [] : [row];
  });
  return [...stay, ...page.running.filter((row) => !was.some((x) => x.id === row.id))].sort((a, b) => a.since - b.since);
}

export function useRunning(mon: string | null): Held & { again: () => Promise<void> } {
  const key = mon ?? "";
  const [held, setHeld] = useState<Held>(() => {
    const page = SHOWN.get(key) ?? null;
    return { page, came: null, rows: page?.running ?? [], why: null };
  });
  const going = useMonland((s) => s.team.reduce((n, m) => n + (mon === null || m.id === mon ? m.going ?? 0 : 0), 0));
  const latest = useRef<{ came: RunningPage | null; rows: Row[]; asked: Map<string, number> }>({ came: null, rows: [], asked: new Map() });
  useEffect(() => {
    const left = () => {
      if (document.visibilityState !== "visible") {
        latest.current.came = null;
      }
    };
    document.addEventListener("visibilitychange", left);
    return () => document.removeEventListener("visibilitychange", left);
  }, []);
  const again = useCallback(async () => {
    const got = await api("/api/running", { query: { since: String(midnight()), ...(mon === null ? {} : { mon }) } });
    if (!got.ok) {
      setHeld((was) => ({ ...was, why: failure(got) }));
      return;
    }
    const page = got.data;
    const missing = latest.current.came === null ? [] : latest.current.rows.filter((row) => !ran(row) && !page.running.some((x) => x.id === row.id)).map((row) => row.id);
    const ends = missing.length === 0 ? null : await ended({ ids: missing });
    const its = latest.current;
    if (its.came === null) {
      [its.came, its.rows, its.asked] = [page, page.running, new Map<string, number>()];
    } else {
      ends?.ok === true && missing.forEach((id) => its.asked.set(id, (its.asked.get(id) ?? 0) + 1));
      its.rows = kept(its.rows, page, ends?.ok === true ? ends.data.rows : [], new Set([...its.asked].filter(([, n]) => n >= ASKED).map(([id]) => id)));
    }
    SHOWN.set(key, page);
    setHeld({ page, came: its.came, rows: its.rows, why: null });
  }, [key, mon]);
  const unsure = held.rows.some((row) => !ran(row) && held.page?.running.some((x) => x.id === row.id) === false);
  usePoll(again, mon !== null && going === 0 && !unsure ? null : EVERY, going);
  return { ...held, again };
}
