import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { DAY, midnight, next_midnight } from "../../lib/time.ts";
import { submon_live, type Row } from "../../lib/tree.ts";
import type { SubmonRow } from "../../protocol/app.ts";
import type { EndedAsk, EndedPage, EndedRow, Reading, RunningPage } from "../../protocol/command.ts";
import { api, type Failed, failure, type Got } from "./api.ts";
import { useMonland } from "./monland.ts";

export const EVERY = 2000;

export function usePoll(ask: (hidden: AbortSignal) => Promise<void>, every: number | null, nudge?: unknown): void {
  useEffect(() => {
    let over = false;
    let hiding = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = async () => {
      if (document.visibilityState !== "visible") {
        return;
      }
      const hidden = hiding.signal;
      await ask(hidden);
      if (!over && !hidden.aborted && every !== null) {
        timer = setTimeout(() => void go(), every);
      }
    };
    const again = () => {
      clearTimeout(timer);
      hiding.abort();
      hiding = new AbortController();
      void go();
    };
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

async function read_computer(hidden: AbortSignal): Promise<void> {
  if (performance.now() - asked < EVERY / 2) {
    return;
  }
  asked = performance.now();
  const got = await api("/api/computer", { init: { signal: hidden } });
  if (hidden.aborted) {
    asked = -Infinity;
    return;
  }
  useReading.setState({ now: got.ok ? got.data : null });
}

export function useComputer(): Reading | null {
  usePoll(read_computer, EVERY);
  return useReading((s) => s.now);
}

export function ran<T extends Row>(row: T): row is Extract<T, EndedRow> {
  return "at" in row;
}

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

export function waiting(row: Row): boolean {
  return !ran(row) && row.waits === true;
}

export async function ended(ask: EndedAsk, signal?: AbortSignal): Promise<Got<EndedPage>> {
  return await api("/api/ended", { query: { ask: JSON.stringify(ask) }, init: { signal } });
}

export function unanswered(got: Failed): string {
  return failure(got) + (got.status === null ? " Trying again…" : "");
}

export type Page = RunningPage & { midnight: number; at: number };

type Held = { page: Page | null; arrival: Page | null; rows: Row[]; why: string | null };

const IDLE = "false 0 0";

const SHOWN = new Map<string, Page>();

// how often an end that isn't there yet is asked for: it can come later than the list without its command
const ASKED = 5;

function kept(was: Row[], page: RunningPage, ends: Row[], lost: Set<string>): Row[] {
  const now = new Map<string, Row>([...ends, ...page.running].map((row) => [row.id, row]));
  const stay = was.flatMap((row): Row[] => {
    const its = now.get(row.id);
    return its !== undefined ? [{ last: row.last, ...its }] : ran(row) || !lost.has(row.id) ? [row] : [];
  });
  return [...stay, ...page.running.filter((row) => !was.some((x) => x.id === row.id))];
}

function useDay(): number {
  const [day, setDay] = useState(midnight);
  useEffect(() => {
    const timer = setTimeout(() => setDay(midnight()), next_midnight() - Date.now() + 100);
    return () => clearTimeout(timer);
  }, [day]);
  return day;
}

export type Runs = Held & { again: (hidden?: AbortSignal) => Promise<void>; let_go: (over: (row: Row) => boolean) => void };

export function useRunning(mon: string | null, only?: SubmonRow[]): Runs {
  const key = mon ?? "";
  const [held, setHeld] = useState<Held>(() => {
    const page = SHOWN.get(key) ?? null;
    return { page, arrival: null, rows: page?.running ?? [], why: null };
  });
  const latest = useRef<{ visit: number; asks: number; told: number; arrival: Page | null; rows: Row[]; asked: Map<string, number> }>({ visit: 0, asks: 0, told: 0, arrival: null, rows: [], asked: new Map() });
  const works = useMonland((s) => s.team.filter((m) => mon === null || m.id === mon).map((m) => [m.busy, m.going ?? 0, m.submons?.filter(submon_live).length ?? 0].join(" ")).join());
  useEffect(() => {
    const left = () => {
      if (document.visibilityState !== "visible") {
        latest.current.visit++;
        latest.current.arrival = null;
      }
    };
    document.addEventListener("visibilitychange", left);
    return () => document.removeEventListener("visibilitychange", left);
  }, []);
  const again = useCallback(async (hidden?: AbortSignal) => {
    const [{ visit }, since, ask] = [latest.current, midnight(), ++latest.current.asks];
    const got = await api("/api/running", { query: { since: String(since), ...(mon === null ? {} : { mon }) }, init: { signal: hidden } });
    if (hidden?.aborted === true || ask < latest.current.told) {
      return;
    }
    if (!got.ok) {
      setHeld((was) => ({ ...was, why: unanswered(got) }));
      return;
    }
    const page = { ...got.data, midnight: since, at: performance.now() };
    const missing = latest.current.arrival === null ? [] : latest.current.rows.filter((row) => !ran(row) && !page.running.some((x) => x.id === row.id)).map((row) => row.id);
    const ends = missing.length === 0 ? null : await ended({ ids: missing });
    const its = latest.current;
    if (its.visit !== visit || ask < its.told) {
      return;
    }
    its.told = ask;
    if (its.arrival === null) {
      [its.arrival, its.rows, its.asked] = [page, page.running, new Map<string, number>()];
    } else {
      ends?.ok === true && missing.forEach((id) => its.asked.set(id, (its.asked.get(id) ?? 0) + 1));
      its.rows = kept(its.rows, page, ends?.ok === true ? ends.data.rows : [], new Set([...its.asked].filter(([, n]) => n >= ASKED).map(([id]) => id)));
    }
    SHOWN.set(key, page);
    setHeld({ page, arrival: its.arrival, rows: its.rows, why: null });
  }, [key, mon]);
  const let_go = useCallback((over: (row: Row) => boolean) => {
    const rows = latest.current.rows.filter((row) => !ran(row) || !over(row));
    latest.current.rows = rows;
    setHeld((was) => ({ ...was, rows }));
  }, []);
  const unsure = held.rows.some((row) => !ran(row) && held.page?.running.some((x) => x.id === row.id) === false);
  const day = useDay();
  const measured = held.page?.shares?.mons.flatMap((m) => m.submons.map((s) => s.submon)) ?? [];
  const at_work = mon === null || (only === undefined ? works !== IDLE : only.some((w) => w.status === "running" || measured.includes(w.id) || held.rows.some((row) => !ran(row) && row.submon === w.id)));
  usePoll(again, at_work || unsure || held.why !== null ? EVERY : null, works + " " + day);
  return { ...held, again, let_go };
}
