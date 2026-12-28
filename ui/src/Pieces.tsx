import { CaretRightIcon } from "@phosphor-icons/react";
import { Link, Navigate, RouterContextProvider, useLocation, useRouter } from "@tanstack/react-router";
import * as Cva from "class-variance-authority";
import * as Cn from "cn";
import * as React from "react";
import { createElement, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import * as JsxRuntime from "react/jsx-runtime";
import * as ReactDom from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { create } from "zustand";
import { MON_ID, SUBMON_ID } from "../../lib/ids.ts";
import * as Md from "../../lib/md.ts";
import { base_of, PATH } from "../../lib/places.ts";
import type { AddonId, AddonRow, Piece, Place, Put, SHARED } from "../../protocol/addon.ts";
import { api, failure, posting } from "./api.ts";
import { Back, needs_of } from "./Back.tsx";
import { Blank } from "./Blank.tsx";
import { DropdownMenuItem, DropdownMenuSeparator, Item, Separator, Spinner } from "./kit/kit.ts";
import { Blocks, PROSE } from "./Markdown.tsx";
import { note, useMonland } from "./monland.ts";
import { useHold } from "./Pages.tsx";
import { Heading } from "./Panel.tsx";
import { meant, own, press_taken } from "./press.ts";
import { ref_add } from "./refs.ts";
import { Words } from "./Waiting.tsx";

type Api = {
  mon      : { id: string; name: string };
  call     : (name: string, input?: Record<string, unknown>) => Promise<string>;
  open     : (to: { mon: string; submon?: string }) => void;
  go       : (path: string, how?: { replace?: boolean }) => void;
  add      : (link: { path: string; label: string; answer?: string }) => void;
  Markdown : ComponentType<{ text: string; line?: boolean }>;
};
type Part = ComponentType<{ monland: Api; state: unknown; path: string; submon?: string }>;
type Module = { css: string } & Partial<Record<(typeof EXPORT)[Place], Part>>;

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
  if (!BOXES.has(addon)) {
    box.dataset.addon = addon;
    own(box, addon);
    BOXES.set(addon, box);
  }
  return box;
}

// module: null when it can't be loaded
const useLoaded = create<Partial<Record<AddonId, { src: string; module: Module | null }>>>(() => ({}));
const WANTED = new Map<AddonId, string>();
const STYLES = new Map<AddonId, HTMLStyleElement>();

export function load({ addon, src }: Piece): void {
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

const EXPORT = { menu: "Menu", page: "Page", head: "Head", panel: "Panel", submon: "Submon", card: "Card", settings: "Settings" } as const;

const EARLY = "What you pressed had only just come there or changed, so nothing was done. Press it again.";
const AWAY = "You were writing somewhere else, so nothing was done. Click or tap the question first, or press Tab.";

function Markdown({ text, line = false }: { text: string; line?: boolean }): ReactNode {
  return line ? <Words text={text} /> : <div className={PROSE}><Blocks x={Md.md_parse(text)} /></div>;
}

type Drawing = { piece: Piece; place: Place; mon: string; path?: string; submon?: { id: string; state: unknown }; className?: string; wait?: ReactNode; fallback?: ReactNode; frame?: (drawn: ReactNode) => ReactNode };

export function Drawn({ piece, place, mon, path = "", submon, className, wait = null, fallback = null, frame = (drawn) => drawn }: Drawing): ReactNode {
  const loaded = useLoaded((s) => s[piece.addon]);
  const [crashed, setCrashed] = useState<typeof loaded>(undefined);
  const name = useMonland((s) => s.team.find((m) => m.id === mon)?.name ?? "");
  const put = useMonland((s) => (s.mon === mon ? s.puts.find((x) => x.addon === piece.addon)?.state : undefined) ?? null);
  const at = piece.src.replace(/\/piece\/.*/, "");
  const { addon } = piece;
  const page = base_of(piece, mon);
  const presses = (piece.press ?? []).join(" ");
  const base = place === "settings" ? "/settings/addon/" + addon : page;
  const led = submon?.id;
  const router = useRouter();
  const monland = useMemo((): Api => ({ mon: { id: mon, name }, Markdown, open: ({ mon: of, submon: its }) => {
    if (!is_id("mon", of) || (its !== undefined && !is_id("submon", its))) {
      throw new Error("open takes the ids of a mon and of a submon of its.");
    }
    void (its === undefined ? router.navigate({ to: "/m/$mon", params: { mon: of } }) : router.navigate({ to: "/m/$mon/s/$submon", params: { mon: of, submon: its } }));
  }, go: (to, how = {}) => void router.navigate({ href: base + checked(to), replace: how.replace === true }), add: ({ path: to, label, answer }) => {
    ref_add(mon, { to: page + checked(to), text: label }, answer);
    void router.navigate({ to: "/m/$mon", params: { mon }, search: needs_of });
  }, call: async (what: unknown, input = {}) => {
    const called = String(what);
    const press = press_taken(addon);
    if (press !== null && presses.split(" ").includes(called) && !meant(press, JSON.stringify([called, input]))) {
      const why = press.away ? AWAY : EARLY;
      note(why, press.high);
      throw new Error(why);
    }
    const [, , kind, id] = at.split("/");
    const got = await api(kind === "previews" ? "/api/previews/:id/call" : "/api/addons/:id/call", { id, init: posting({ mon, name: called, input, submon: led, pressed: press !== null }) });
    if (!got.ok) {
      throw new Error(failure(got));
    }
    return got.data.text;
  } }), [at, base, page, addon, presses, mon, name, led, router]);
  if (loaded === undefined) {
    return wait;
  }
  const Part = loaded.module?.[EXPORT[place]];
  return Part === undefined || crashed === loaded ? fallback : frame(
    <Apart key={loaded.src} addon={piece.addon} className={className} wait={place === "menu" ? piece.name : wait} onCrash={(err) => {
      console.error("The addon " + piece.addon + "'s " + EXPORT[place] + " crashed:", err);
      place === "menu" && forget(piece.addon);
      setCrashed(loaded);
    }}><RouterContextProvider router={router}><Part monland={monland} state={submon === undefined ? put : submon.state} path={path} submon={led} /></RouterContextProvider></Apart>,
  );
}

function checked(path: unknown): string {
  if (typeof path !== "string" || !PATH.test(path)) {
    throw new Error("A path is what follows the page's address, such as /3 or ?all=1.");
  }
  return path;
}

// a React root of its own: in the app's, a piece that waits hides the app,
// and one that throws as it leaves ends it
function Apart({ addon, className, wait, onCrash, children }: { addon: AddonId; className: string | undefined; wait: ReactNode; onCrash: (err: unknown) => void; children: ReactNode }): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const root = useRef<Root>(null);
  const crash = useRef(onCrash);
  useLayoutEffect(() => {
    if (box.current === null) {
      return;
    }
    const disown = own(box.current, addon);
    const made = createRoot(box.current, { onUncaughtError: (err) => crash.current(err) });
    root.current = made;
    // React can't end a root while it draws another
    return () => {
      disown();
      queueMicrotask(() => made.unmount());
    };
  }, [addon]);
  useLayoutEffect(() => root.current?.render(<Suspense fallback={wait}>{children}</Suspense>), [wait, children]);
  return <div ref={box} data-addon={addon} className={className} />;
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
      <Row piece={piece} list="menu" divider={<DropdownMenuSeparator />} className={MENU_ROW} link={(label) => <DropdownMenuItem className="absolute inset-0" label={piece.name} aria-labelledby={label} render={<Link to={base_of(piece, mon)} replace />} />}>{drawn}</Row>
    )} />
  ));
}

export function PanelPieces({ mon }: { mon: string }): ReactNode {
  return usePieces("menu").filter((piece) => !piece.places.includes("panel")).map((piece) => (
    <Drawn key={piece.addon} piece={piece} place="menu" mon={mon} wait={<Held addon={piece.addon} list="panel" />} frame={(drawn) => (
      <Row piece={piece} list="panel" divider={<Separator className="mx-4 my-1 data-horizontal:w-auto" />} className={PANEL_ROW} link={(label) => <Item size="xs" className="absolute inset-0" aria-labelledby={label} render={<Link to={base_of(piece, mon)} />} />}>{drawn}</Row>
    )} />
  ));
}

const STOPPED = "This part stopped working. Open it again to try once more.";

export function PanelParts({ mon }: { mon: string }): ReactNode {
  return usePieces("panel").map((piece) => (
    <section key={piece.addon} aria-label={piece.name}>
      <Heading>{piece.places.includes("page") ? <Link to={base_of(piece, mon)} className="inline-flex items-center gap-1.5">{piece.name}<CaretRightIcon weight="bold" className="size-4 text-muted-foreground" /></Link> : piece.name}</Heading>
      <Drawn piece={piece} place="panel" mon={mon} fallback={<Blank>{STOPPED}</Blank>} />
    </section>
  ));
}

export function SubmonParts({ mon, submon, puts }: { mon: string; submon: string; puts: Put[] }): ReactNode {
  return usePieces("submon").map((piece) => <Drawn key={piece.addon} piece={piece} place="submon" mon={mon} submon={{ id: submon, state: puts.find((x) => x.addon === piece.addon)?.state ?? null }} className="mx-[calc(var(--gut)+1.375rem)] mb-2" />);
}

export function page_at(pieces: Piece[], mon: string, pathname: string): { piece: Piece; rest: string } | null {
  for (const piece of pieces) {
    const base = [base_of(piece, mon), base_of({ ...piece, address: null }, mon)].find((b) => pathname === b || pathname.startsWith(b + "/"));
    if (base !== undefined && piece.places.includes("page")) {
      return { piece, rest: pathname.slice(base.length) };
    }
  }
  return null;
}

export function AddonPage({ mon }: { mon: string }): ReactNode {
  const { pathname, searchStr, hash } = useLocation();
  const at = page_at(usePieces("page"), mon, pathname);
  const told = useMonland((s) => s.greeted);
  const known = useMonland((s) => s.team.some((m) => m.id === mon));
  const held = useMonland((s) => s.mon === mon && s.loaded);
  useHold(mon);
  const loading = <Spinner className="mx-auto mt-10 text-muted-foreground" />;
  if (told && at === null && pathname === "/m/" + mon + "/addon/this-pc") {
    return <Navigate to="/pc" replace />;
  }
  if (told && !known) {
    return <Bare to="/" title="Not found"><Blank>There is no such mon here.</Blank></Bare>;
  }
  if (at === null) {
    const [, , , first, id] = pathname.split("/");
    return <Bare to={"/m/" + mon} title={told ? "Addon" : ""}>{told ? <Absent place="page" its={(x) => (first === "addon" ? x.id === id : x.app?.address === first)} none={first === "addon" && id !== undefined ? "There is no addon " + id + " here." : "There is no such page here."} /> : null}</Bare>;
  }
  const { piece, rest } = at;
  const title = <h1>{piece.name}</h1>;
  const drawn = { piece, mon, path: rest + searchStr + (hash === "" ? "" : "#" + hash) };
  return (
    <section key={pathname} className="page">
      <header className="head">
        {rest === "" ? <Back to={"/m/" + mon} label="Back to the chat" /> : <Back to={pathname.slice(0, pathname.length - rest.length)} label="Back" />}
        {piece.places.includes("head") ? held ? <Drawn {...drawn} place="head" className="flex min-w-0 flex-1 items-center gap-2" fallback={title} /> : null : title}
      </header>
      <div className="scroll">
        {held ? <Drawn {...drawn} place="page" className="px-5.5 pt-1" wait={loading} fallback={<Blank>{"This page of " + piece.name + " stopped working. Open it again to try once more, or turn " + piece.name + " off in Settings."}</Blank>} /> : loading}
      </div>
    </section>
  );
}

export function AddonSettings({ addon }: { addon: string }): ReactNode {
  const { pathname, searchStr, hash } = useLocation();
  const piece = usePieces("settings").find((x) => x.addon === addon);
  const told = useMonland((s) => s.greeted);
  const mon = useMonland((s) => s.mon);
  const rest = pathname.slice(("/settings/addon/" + addon).length);
  return (
    <Bare key={pathname} to={rest === "" ? "/settings" : "/settings/addon/" + addon} title={piece?.name ?? (told ? "Addon" : "")}>
      {piece !== undefined ? <Drawn piece={piece} place="settings" mon={mon} path={rest + searchStr + (hash === "" ? "" : "#" + hash)} className="px-5.5 pt-1" wait={<Spinner className="mx-auto mt-10 text-muted-foreground" />} fallback={<Blank>{STOPPED}</Blank>} />
        : told ? <Absent place="settings" its={(x) => x.id === addon} none={"There is no addon " + addon + " here."} /> : null}
    </Bare>
  );
}

function Bare({ to, title, children }: { to: string; title: string; children: ReactNode }): ReactNode {
  return (
    <section className="page">
      <header className="head"><Back to={to} label="Back" /><h1>{title}</h1></header>
      <div className="scroll">{children}</div>
    </section>
  );
}

function Absent({ place, its, none }: { place: "page" | "settings"; its: (row: AddonRow) => boolean; none: string }): ReactNode {
  const [rows, setRows] = useState<AddonRow[] | null>(null);
  useEffect(() => void api("/api/addons").then((got) => got.ok && setRows(got.data.addons)), []);
  return rows === null ? null : <Blank>{absent(rows.find(its), place) ?? none}</Blank>;
}

function absent(row: AddonRow | undefined, place: "page" | "settings"): string | null {
  if (row === undefined) {
    return null;
  }
  const what = place === "page" ? "page" : "settings screen";
  if (!row.on) {
    return row.name + " is off, so its " + what + " is too. You can turn it on in Settings.";
  }
  return row.app?.places.includes(place) === true ? "This " + what + " of " + row.name + " can't be shown. Settings says why." : row.name + " has no " + what + ".";
}
