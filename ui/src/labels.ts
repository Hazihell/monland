import { useEffect } from "react";
import { create } from "zustand";
import { get, parse, str } from "../../lib/json.ts";
import type { Piece } from "../../protocol/addon.ts";
import { api, posting } from "./api.ts";
import { useMonland } from "./monland.ts";

type Named = { piece: Piece; mon: string; path: string };

type Label = { label: string; mark?: string };

// links: how many are drawn; at: when it was last asked, 0 for one to ask; one
// that was asked before is asked again only as it is drawn
type Path = { links: number; at: number; before: boolean };

type Pages = { piece: Piece; mon: string; paths: Map<string, Path>; timer?: ReturnType<typeof setTimeout> };

const FRESH_MS = 10e3;
const SOON_MS = 30;
const MOST = 200;

const PAGES = new Map<string, Pages>();

const useLabels = create<Record<string, Label | undefined>>(() => ({}));

const page_of = (piece: Piece, mon: string) => piece.addon + " " + mon + " ";

const same = (a: Label | undefined, b: Label | undefined) => a?.label === b?.label && a?.mark === b?.mark;

function ask_soon(pages: Pages): void {
  pages.timer ??= setTimeout(() => {
    pages.timer = undefined;
    const old = [...pages.paths].filter(([, p]) => (p.links > 0 || !p.before) && Date.now() - p.at > FRESH_MS).map(([path]) => path);
    for (let k = 0; k < old.length; k += MOST) {
      void ask(pages, old.slice(k, k + MOST));
    }
  }, SOON_MS);
}

async function ask({ piece, mon, paths }: Pages, these: string[]): Promise<void> {
  these.forEach((path) => {
    const p = paths.get(path);
    p !== undefined && Object.assign(p, { at: Date.now(), before: true });
  });
  const got = await api("/api/addons/:id/call", { id: piece.addon, init: posting({ mon, name: piece.labels, input: { paths: these } }) });
  if (!got.ok) {
    return;
  }
  const said = parse(got.data.text);
  const was = useLabels.getState();
  const page = page_of(piece, mon);
  useLabels.setState(Object.fromEntries(these.flatMap((path) => {
    const label = str(get(get(said, path), "label"));
    const now = label === undefined ? undefined : { label, mark: str(get(get(said, path), "mark")) };
    return same(was[page + path], now) ? [] : [[page + path, now]];
  })));
}

const state_in = ({ puts }: ReturnType<typeof useMonland.getState>, addon: string) => puts.find((p) => p.addon === addon)?.state;

useMonland.subscribe((now, was) => {
  // what the server first tells is known to a label just asked for
  if (now.greeted && !was.greeted) {
    PAGES.forEach(ask_soon);
  }
  if (now.puts === was.puts || !was.greeted) {
    return;
  }
  for (const pages of PAGES.values()) {
    if (pages.mon === now.mon && state_in(now, pages.piece.addon) !== state_in(was, pages.piece.addon)) {
      pages.paths.forEach((p) => { p.at = 0; });
      ask_soon(pages);
    }
  }
});

function pages_of(piece: Piece, mon: string): Pages {
  const name = page_of(piece, mon);
  const pages = PAGES.get(name) ?? { piece, mon, paths: new Map<string, Path>() };
  PAGES.set(name, pages);
  pages.piece = piece;
  return pages;
}

// before its link is drawn
export function label_soon({ piece, mon, path }: Named): void {
  if (piece.labels === undefined) {
    return;
  }
  const pages = pages_of(piece, mon);
  if (!pages.paths.has(path)) {
    pages.paths.set(path, { links: 0, at: 0, before: false });
    ask_soon(pages);
  }
}

export function useLabel(at: Named | null): Label | undefined {
  const piece = at?.piece.labels === undefined ? undefined : at.piece;
  const { mon = "", path = "" } = at ?? {};
  useEffect(() => {
    if (piece === undefined) {
      return undefined;
    }
    const pages = pages_of(piece, mon);
    const p = pages.paths.get(path) ?? { links: 0, at: 0, before: false };
    pages.paths.set(path, p);
    p.links++;
    ask_soon(pages);
    return () => {
      p.links--;
    };
  }, [piece, mon, path]);
  return useLabels((s) => (piece === undefined ? undefined : s[page_of(piece, mon) + path]));
}
