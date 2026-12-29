import { useCallback, useEffect } from "react";
import type { Part, Version, Versions, When } from "./format.ts";
import { why, type Piece } from "./shared.ts";
import { state_of } from "./state.ts";

export type Mon = { id: string; name: string; archived: boolean };

export type Listed = Versions & { shipped: boolean; original: boolean };

type Known = { when: When; formats: Listed[]; mons: Mon[] };

// key: names a part while it is moved and renamed
export type Drafted = Part & { key: string };

// n: the version it was begun from
type Draft = { n: number; name: string; use: string; mons: "all" | string[]; parts: Drafted[] };

// drafts: what isn't saved yet, by format, kept as the user goes elsewhere
type Setup = { known: Known | null; failed: string; drafts: Partial<Record<string, Draft>>; busy: boolean };

export const SETUP = state_of<Setup>({ known: null, failed: "", drafts: {}, busy: false });

export const NEW = "new";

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

type Opened = { at: Listed | undefined; draft: Draft; changed: boolean; known: Known | null };

export function useDraft(id: string): Opened {
  const { known, drafts } = SETUP.use();
  const at = known?.formats.find((f) => f.now.format.id === id);
  const kept = at === undefined ? BLANK : draft_from(at.now);
  const draft = drafts[id] ?? kept;
  return { at, draft, changed: JSON.stringify(told(draft)) !== JSON.stringify(told(kept)), known };
}

export function draft_set(id: string, draft: Draft | undefined): void {
  SETUP.share({ drafts: { ...SETUP.now().drafts, [id]: draft } });
}

type Call = (name: "when" | "format" | "back" | "drop", input: Record<string, unknown>) => Promise<{ id?: string; why?: string }>;

export function useCall(monland: Piece["monland"]): Call {
  return useCallback(async (name, input) => {
    SETUP.share({ busy: true });
    try {
      const got: unknown = JSON.parse(await monland.call(name, input));
      const { id, ...known } = got as Known & { id?: string };
      SETUP.share({ known, busy: false });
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

// a mon may change a format while the user looks at it
export function useSetup(monland: Piece["monland"]): void {
  useEffect(() => {
    let left = false;
    const load = () => monland.call("setup").then((text) => {
      if (!left && !SETUP.now().busy && text !== JSON.stringify(SETUP.now().known)) {
        const known: unknown = JSON.parse(text);
        SETUP.share({ known: known as Known, failed: "" });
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
