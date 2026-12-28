import { Link, Navigate, useRouter } from "@tanstack/react-router";
import * as Cva from "class-variance-authority";
import * as Cn from "cn";
import * as React from "react";
import { createElement, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import * as JsxRuntime from "react/jsx-runtime";
import * as ReactDom from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { create } from "zustand";
import { MON_ID, SUBMON_ID } from "../../lib/ids.ts";
import type { AddonId, AddonRow, Piece, Place, SHARED } from "../../protocol/addon.ts";
import { api, failure, posting } from "./api.ts";
import { Back } from "./Back.tsx";
import { Blank } from "./Blank.tsx";
import { DropdownMenuItem, DropdownMenuSeparator, Item, Separator, Spinner } from "./kit/kit.ts";
import { useMonland } from "./monland.ts";
import { useHold } from "./Pages.tsx";

type Api = { call: (name: string, input?: Record<string, unknown>) => Promise<string>; open: (to: { mon: string; submon?: string }) => void };
type Module = { css: string; Menu?: ComponentType<{ monland: Api }>; Page?: ComponentType<{ monland: Api }> };

type Name = (typeof SHARED)[number];

const OWN: Partial<Record<Name, object>> = { react: React, "react/jsx-runtime": JsxRuntime, "react-dom": ReactDom, "class-variance-authority": Cva, cn: Cn };

declare global {
  var $monland: (names: Name[], addon: AddonId) => Promise<Record<string, object>>;
}

globalThis.$monland = async (names, addon) => {
  const all: Partial<Record<Name, object>> = names.every((name) => name in OWN) ? OWN : { ...OWN, ...(await import("./base.ts")).BASE };
  return Object.fromEntries(names.map((name) => [name, { __esModule: true, ...popping({ ...all[name] }, addon) }]));
};

// what a piece pops up is drawn at the end of the page, where its styles
// don't reach unless it stands in a box of the piece's
function popping(module: Record<string, unknown>, addon: AddonId): Record<string, unknown> {
  return Object.fromEntries(Object.entries(module).map(([name, part]) => {
    if (typeof part !== "object" || part === null || !("Portal" in part)) {
      return [name, part];
    }
    const Portal = part.Portal as ComponentType<{ container?: HTMLElement }>;
    return [name, { ...part, Portal: (props: object) => createElement(Portal, { container: box_of(addon), ...props }) }];
  }));
}

const BOXES = new Map<AddonId, HTMLElement>();

function box_of(addon: AddonId): HTMLElement {
  const box = BOXES.get(addon) ?? document.body.appendChild(document.createElement("div"));
  box.dataset.addon = addon;
  BOXES.set(addon, box);
  return box;
}

// module: null when it can't be loaded
const useLoaded = create<Partial<Record<AddonId, { src: string; module: Module | null }>>>(() => ({}));
const WANTED = new Map<AddonId, string>();
const STYLES = new Map<AddonId, HTMLStyleElement>();

function load({ addon, src }: Piece): void {
  if (WANTED.get(addon) === src && useLoaded.getState()[addon]?.module !== null) {
    return;
  }
  WANTED.set(addon, src);
  const loaded = (module: Module | null) => {
    if (WANTED.get(addon) !== src) {
      return;
    }
    if (module === null) {
      forget(addon);
    } else {
      const style = STYLES.get(addon) ?? document.head.appendChild(document.createElement("style"));
      style.textContent = module.css;
      STYLES.set(addon, style);
    }
    useLoaded.setState({ [addon]: { src, module } });
  };
  import(/* @vite-ignore */ src).then((module: Module) => loaded(module), (err: unknown) => {
    console.error("The addon " + addon + "'s piece can't be loaded:", err);
    loaded(null);
  });
}

const NONE: Piece[] = [];

export function usePieces(place: Place): Piece[] {
  const all = useMonland((s) => s.pieces);
  const pieces = useMemo(() => (all.length === 0 ? NONE : all.filter((piece) => piece.places.includes(place))), [all, place]);
  useEffect(() => pieces.forEach(load), [pieces]);
  return pieces;
}

const IDS = { mon: new RegExp("^" + MON_ID + "$"), submon: new RegExp("^" + SUBMON_ID + "$") };

// what isn't text would be tested as one text and opened as another
function is_id(kind: keyof typeof IDS, x: unknown): boolean {
  return typeof x === "string" && IDS[kind].test(x);
}

const EXPORT = { menu: "Menu", page: "Page" } as const;

export function Drawn({ piece, place, mon, wait = null, fallback = null, frame = (drawn) => drawn }: { piece: Piece; place: Place; mon: string; wait?: ReactNode; fallback?: ReactNode; frame?: (drawn: ReactNode) => ReactNode }): ReactNode {
  const loaded = useLoaded((s) => s[piece.addon]);
  const [crashed, setCrashed] = useState<typeof loaded>(undefined);
  const at = piece.src.replace(/\/piece\/.*/, "");
  // none in a preview
  const router = useRouter({ warn: false }) as ReturnType<typeof useRouter> | undefined;
  const monland = useMemo((): Api => ({ open: ({ mon: of, submon }) => {
    if (!is_id("mon", of) || (submon !== undefined && !is_id("submon", submon))) {
      throw new Error("open takes the ids of a mon and of a submon of its.");
    }
    void (submon === undefined ? router?.navigate({ to: "/m/$mon", params: { mon: of } }) : router?.navigate({ to: "/m/$mon/s/$submon", params: { mon: of, submon } }));
  }, call: async (name, input = {}) => {
    const [, , kind, id] = at.split("/");
    const got = await api(kind === "previews" ? "/api/previews/:id/call" : "/api/addons/:id/call", { id, init: posting({ mon, name, input }) });
    if (!got.ok) {
      throw new Error(failure(got));
    }
    return got.data.text;
  } }), [at, mon, router]);
  if (loaded === undefined) {
    return wait;
  }
  const Part = loaded.module?.[EXPORT[place]];
  return Part === undefined || crashed === loaded ? fallback : frame(
    <Apart key={loaded.src} addon={piece.addon} wait={place === "menu" ? piece.name : wait} onCrash={(err) => {
      console.error("The addon " + piece.addon + "'s " + EXPORT[place] + " crashed:", err);
      place === "menu" && forget(piece.addon);
      setCrashed(loaded);
    }}><Part monland={monland} /></Apart>,
  );
}

// a React root of its own: in the app's, a piece that waits hides the app,
// and one that throws as it leaves ends it
function Apart({ addon, wait, onCrash, children }: { addon: AddonId; wait: ReactNode; onCrash: (err: unknown) => void; children: ReactNode }): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const root = useRef<Root>(null);
  const crash = useRef(onCrash);
  useLayoutEffect(() => {
    if (box.current === null) {
      return;
    }
    const made = createRoot(box.current, { onUncaughtError: (err) => crash.current(err) });
    root.current = made;
    // React can't end a root while it draws another
    return () => queueMicrotask(() => made.unmount());
  }, []);
  useLayoutEffect(() => root.current?.render(<Suspense fallback={wait}>{children}</Suspense>), [wait, children]);
  return <div ref={box} data-addon={addon} />;
}

type List = "menu" | "panel";

function tall(addon: AddonId, list: List): string {
  return "monland.row." + list + "." + addon;
}

function forget(addon: AddonId): void {
  localStorage.removeItem(tall(addon, "menu"));
  localStorage.removeItem(tall(addon, "panel"));
}

// the row is one link to the addon's page: what the piece draws lies over it,
// out of reach, so its colors stay its own as the row is lit
function Row({ piece, list, divider, className, children, link }: { piece: Piece; list: List; divider: ReactNode; className: string; children: ReactNode; link: (label: string) => ReactNode }): ReactNode {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const paged = piece.places.includes("page");
  useLayoutEffect(() => {
    const seen = new ResizeObserver(([row]) => localStorage.setItem(tall(piece.addon, list), String(row.contentRect.height)));
    box.current && seen.observe(box.current);
    return () => seen.disconnect();
  }, [piece.addon, list]);
  return (
    <div ref={box} className="flow-root">
      {divider}
      <div className={Cn.cn("relative", className)}>
        {paged ? link(id) : null}
        <div id={id} className={Cn.cn("relative font-medium", paged && "pointer-events-none")}>{children}</div>
      </div>
    </div>
  );
}

// the row's place as tall as it last was, so nothing moves as it comes
function Held({ addon, list }: { addon: AddonId; list: List }): ReactNode {
  return <div style={{ height: Number(localStorage.getItem(tall(addon, list))) }} />;
}

const MENU_ROW = "px-3 py-2.5 [--row-gap:--spacing(3.5)] [&_svg]:text-act-ink";
const PANEL_ROW = "py-2.5 ps-5.5 pe-4 [--row-gap:--spacing(4.5)] [&_svg]:text-act-ink";

export function MenuPieces({ mon }: { mon: string }): ReactNode {
  return usePieces("menu").map((piece) => (
    <Drawn key={piece.addon} piece={piece} place="menu" mon={mon} wait={<Held addon={piece.addon} list="menu" />} frame={(drawn) => (
      <Row piece={piece} list="menu" divider={<DropdownMenuSeparator />} className={MENU_ROW} link={(label) => <DropdownMenuItem className="absolute inset-0" label={piece.name} aria-labelledby={label} render={<Link to="/m/$mon/addon/$addon" params={{ mon, addon: piece.addon }} replace />} />}>{drawn}</Row>
    )} />
  ));
}

export function PanelPieces({ mon }: { mon: string }): ReactNode {
  return usePieces("menu").map((piece) => (
    <Drawn key={piece.addon} piece={piece} place="menu" mon={mon} wait={<Held addon={piece.addon} list="panel" />} frame={(drawn) => (
      <Row piece={piece} list="panel" divider={<Separator className="mx-4 my-1 data-horizontal:w-auto" />} className={PANEL_ROW} link={(label) => <Item size="xs" className="absolute inset-0" aria-labelledby={label} render={<Link to="/m/$mon/addon/$addon" params={{ mon, addon: piece.addon }} />} />}>{drawn}</Row>
    )} />
  ));
}

export function AddonPage({ mon, addon }: { mon: string; addon: string }): ReactNode {
  const piece = usePieces("page").find((x) => x.addon === addon);
  const told = useMonland((s) => s.greeted);
  useHold(mon);
  if (told && piece === undefined && addon === "this-pc") {
    return <Navigate to="/pc" replace />;
  }
  return (
    <section className="page">
      <header className="head">
        <Back to={"/m/" + mon} label="Back to the chat" />
        <h1>{piece?.name ?? (told ? "Addon" : "")}</h1>
      </header>
      <div className="scroll">
        {piece !== undefined ? <div className="px-5.5 pt-1"><Drawn piece={piece} place="page" mon={mon} wait={<Spinner className="mx-auto mt-10 text-muted-foreground" />} fallback={<Blank>{"This page of " + piece.name + " stopped working. Open it again to try once more, or turn " + piece.name + " off in Settings."}</Blank>} /></div>
          : told ? <Absent addon={addon} /> : null}
      </div>
    </section>
  );
}

function Absent({ addon }: { addon: string }): ReactNode {
  const [row, setRow] = useState<AddonRow | null | undefined>(undefined);
  const read = useCallback(() => api("/api/addons").then((got) => got.ok && setRow(got.data.addons.find((x) => x.id === addon) ?? null)), [addon]);
  useEffect(() => void read(), [read]);
  return row === undefined ? null : <Blank>{absent(row, addon)}</Blank>;
}

function absent(row: AddonRow | null, addon: string): string {
  if (row === null) {
    return "There is no addon " + addon + " here.";
  }
  if (!row.on) {
    return row.name + " is off, so its page is too. You can turn it on in Settings.";
  }
  return row.app?.places.includes("page") === true ? "This page of " + row.name + " can't be shown. Settings says why." : row.name + " has no page.";
}
