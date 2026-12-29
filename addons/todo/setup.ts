import { useCallback, useEffect } from "react";
import { NEW, type Part, type Version, type Versions, type When } from "./format.ts";
import { why, type Piece } from "./shared.ts";
import { shared_state } from "./state.ts";

export type Mon = { id: string; name: string; archived: boolean };

export type Listed = Versions & { shipped: boolean; original: boolean };

type Known = { when: When; formats: Listed[]; mons: Mon[] };

// key: names a part while it is moved and renamed
export type Drafted = Part & { key: string };

// n: the version it was begun from
type Draft = { n: number; name: string; use: string; mons: "all" | string[]; parts: Drafted[] };

type Setup = { known: Known | null; failed: string; drafts: ReadonlyMap<string, Draft>; busy: boolean };

export const SETUP = shared_state<Setup>({ known: null, failed: "", drafts: new Map(), busy: false });

const EVERY = 2000;

const OPEN = /^(?:\/|\?open=)([a-z0-9-]+)$/;

export function open_of(path: string): string | null {
  return OPEN.exec(path)?.[1] ?? null;
}

function draft_from({ n, format: { name, use, mons, parts } }: Version): Draft {
  return { n, name, use, mons, parts: parts.map((p) => ({ ...p, key: p.name })) };
}

const BLANK: Draft = { n: 0, name: "", use: "", mons: "all", parts: [] };

const plain = (parts: Part[]): Part[] => parts.map(({ name, says, picture }) => ({ name, says, picture }));

const told = ({ name, use, mons, parts }: Draft) => ({ name, use, mons, parts: plain(parts) });

const alike = (a: Draft, b: Draft): boolean => JSON.stringify(told(a)) === JSON.stringify(told(b));

function kept_of(known: Known | null, id: string): { at: Listed | undefined; kept: Draft } {
  const at = known?.formats.find((f) => f.now.format.id === id);
  return { at, kept: at === undefined ? BLANK : draft_from(at.now) };
}

type Opened = { at: Listed | undefined; draft: Draft; changed: boolean; known: Known | null };

export function useDraft(id: string): Opened {
  const { known, drafts } = SETUP.use();
  const { at, kept } = kept_of(known, id);
  const draft = drafts.get(id) ?? kept;
  return { at, draft, changed: !alike(draft, kept), known };
}

export function draft_set(id: string, draft: Draft | undefined): void {
  const drafts = new Map(SETUP.now().drafts);
  draft === undefined || alike(draft, kept_of(SETUP.now().known, id).kept) ? drafts.delete(id) : drafts.set(id, draft);
  SETUP.share({ drafts });
}

// sent: the draft as the call left with it; what was written since stays
export function draft_dropped(id: string, sent: Draft | undefined): void {
  if (SETUP.now().drafts.get(id) === sent) {
    draft_set(id, undefined);
  }
}

export function draft_saved(id: string, sent: Draft, as: string): void {
  const { drafts, known } = SETUP.now();
  const later = drafts.get(id);
  draft_set(id, undefined);
  if (later !== undefined && later !== sent) {
    draft_set(as, { ...later, n: kept_of(known, as).kept.n });
  }
}

function learn(known: Known): void {
  const drafts = new Map([...SETUP.now().drafts].filter(([id]) => id === NEW || known.formats.some((f) => f.now.format.id === id)));
  SETUP.share({ known, drafts, failed: "" });
}

type Call = (name: "when" | "format" | "back" | "drop", input: Record<string, unknown>) => Promise<{ id?: string; why?: string }>;

export function useCall(monland: Piece["monland"]): Call {
  return useCallback(async (name, input) => {
    SETUP.share({ busy: true });
    try {
      const got: unknown = JSON.parse(await monland.call(name, input));
      const { id, ...known } = got as Known & { id?: string };
      learn(known);
      SETUP.share({ busy: false });
      return { id };
    } catch (err) {
      SETUP.share({ busy: false });
      return { why: why(err) };
    }
  }, [monland]);
}

export function save_of(id: string, draft: Draft): Record<string, unknown> {
  return { ...(id === NEW ? {} : { id }), ...told(draft) };
}

export function useSetup(monland: Piece["monland"]): void {
  useEffect(() => {
    let left = false;
    const load = () => monland.call("setup").then((text) => {
      if (!left && !SETUP.now().busy && text !== JSON.stringify(SETUP.now().known)) {
        const known: unknown = JSON.parse(text);
        learn(known as Known);
      }
    }, (err: unknown) => left || SETUP.share({ failed: why(err) }));
    void load();
    const timer = setInterval(() => document.visibilityState === "visible" && !SETUP.now().busy && void load(), EVERY);
    return () => {
      left = true;
      clearInterval(timer);
    };
  }, [monland]);
}
