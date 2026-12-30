import { CaretRightIcon } from "@phosphor-icons/react";
import { Link, Navigate, RouterContextProvider, useLocation, useRouter, useSearch } from "@tanstack/react-router";
import * as Cva from "class-variance-authority";
import * as Cn from "cn";
import * as React from "react";
import { createElement, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import * as JsxRuntime from "react/jsx-runtime";
import * as ReactDom from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { create } from "zustand";
import { MON_ID, SUBMON_ID } from "../../lib/ids.ts";
import * as Md from "../../lib/md.ts";
import { base_of, PATH } from "../../lib/places.ts";
import type { AddonId, AddonRow, Link as Linked, Piece, Place, Put, SHARED } from "../../protocol/addon.ts";
import { AddonIcon, LinkName } from "./AddonLink.tsx";
import { AddonSwitch } from "./AddonSwitch.tsx";
import { ItsAnswers, MonBar } from "./Answers.tsx";
import { api, failure, posting } from "./api.ts";
import { Face } from "./Avatar.tsx";
import { wanting } from "../../lib/answers.ts";
import { Asked, useWaiting } from "./Asked.tsx";
import { Back, is_over, needs_of, type Needs } from "./Back.tsx";
import { Blank } from "./Blank.tsx";
import { DropdownMenuItem, DropdownMenuSeparator, Item, Separator, Spinner } from "./kit/kit.ts";
import { Blocks, PROSE } from "./Markdown.tsx";
import { useKept } from "./kept.ts";
import { BESIDE, useMedia } from "./media.ts";
import { note, useMonland } from "./monland.ts";
import { useHold } from "./Pages.tsx";
import { Heading } from "./Panel.tsx";
import { meant, own, press_taken } from "./press.ts";
import { ref_add } from "./refs.ts";
import { Covers } from "./settled.ts";
import { submon_seed, SubmonFace, useSubmons } from "./Submons.tsx";
import { viewer_open } from "./Viewer.tsx";
import { Words } from "./Waiting.tsx";

type Api = {
  mon      : { id: string; name: string };
  call     : (name: string, input?: Record<string, unknown>) => Promise<string>;
  open     : (to: { mon: string; submon?: string }) => void;
  go       : (path: string, how?: { replace?: boolean; back?: boolean }) => void;
  add      : (link: { path: string; label: string; name?: string; answer?: string }) => void;
  view     : (picture: HTMLImageElement) => void;
  note     : (text: string) => void;
  Markdown : ComponentType<{ text: string; line?: boolean }>;
  Waits    : ComponentType;
  Answers  : ComponentType<{ wait: string }>;
  Switch   : ComponentType;
  Face     : ComponentType<{ submon: string; size: number }>;
};
// no: which time in a row the page is arrived at; back: this time by the
// browser's back or forward; fresh: the state is no older copy that a newer
// one is still to follow
type Visit = { no: number; back: boolean; fresh: boolean };
type Part = ComponentType<{ monland: Api; state: unknown; path: string; waits: number; submon?: string; visit?: Visit; open?: string }>;
type Module = { css: string; beside?: (path: string) => unknown } & Partial<Record<(typeof EXPORT)[Drawable], Part>>;

type Drawable = Exclude<Place, "beside">;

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
// don't reach unless it stands in a box of the piece's. A dialog lies over the
// app's own questions; one kept mounted is there while closed too
function popping(module: Record<string, unknown>, addon: AddonId): Record<string, unknown> {
  return Object.fromEntries(Object.entries(module).map(([name, part]) => {
    if (typeof part !== "object" || part === null || !("Portal" in part)) {
      return [name, part];
    }
    const Portal = part.Portal as ComponentType<{ container?: HTMLElement; children?: ReactNode }>;
    const dialog = "Backdrop" in part && "Title" in part;
    return [name, { ...part, Portal: ({ children, ...props }: { keepMounted?: boolean; children?: ReactNode }) => createElement(Portal, { container: box_of(addon), ...props }, dialog && props.keepMounted !== true ? <Covers /> : null, children) }];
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

export function is_loaded({ addon }: Piece): boolean {
  return useLoaded.getState()[addon] !== undefined;
}

const NONE: Piece[] = [];

export function usePieces(place: Place): Piece[] {
  const all = useMonland((s) => s.pieces);
  const pieces = useMemo(() => (all.length === 0 ? NONE : all.filter((piece) => piece.places.includes(place)).sort((a, b) => Number(b.top === true) - Number(a.top === true))), [all, place]);
  useEffect(() => pieces.forEach(load), [pieces]);
  return pieces;
}

const IDS = { mon: new RegExp("^" + MON_ID + "$"), submon: new RegExp("^" + SUBMON_ID + "$") };

// what isn't text would be tested as one text and opened as another
function is_id(kind: keyof typeof IDS, x: unknown): boolean {
  return typeof x === "string" && IDS[kind].test(x);
}

const EXPORT = { menu: "Menu", page: "Page", head: "Head", lead: "Lead", foot: "Foot", panel: "Panel", submon: "Submon", card: "Card", settings: "Settings", "settings-head": "SettingsHead", "settings-foot": "SettingsFoot" } as const satisfies Record<Drawable, string>;

const EARLY = "What you pressed had only just come there or changed, so nothing was done. Press it again.";
const AWAY = "You were writing somewhere else, so nothing was done. Click or tap the question first, or press Tab.";

function Markdown({ text, line = false }: { text: string; line?: boolean }): ReactNode {
  return line ? <Words text={text} /> : <div className={PROSE}><Blocks x={Md.md_parse(text)} /></div>;
}

// what waits on the user in this mon but the addon's own
function Others({ mon, addon }: { mon: string; addon: AddonId }): ReactNode {
  const others = useKept(useMonland((s) => s.team).filter((m) => m.id === mon), (w) => w.$ !== "put" || w.addon !== addon);
  return others.length === 0 ? null : <div className="grid grid-cols-1 gap-2"><Asked all={others} /></div>;
}

export const NEEDS = "?needs=1";

// the place in the history the browser last went back or forward to: a page
// opened at it again is no new arrival
let returned: string | undefined;
window.addEventListener("popstate", (ev: PopStateEvent) => {
  returned = (ev.state as { __TSR_key?: string } | null)?.__TSR_key;
}, true);

// a link to where the page is already leaves the address as it was, but loads
// it again. within: of a list that stays as the page beside it changes, the
// address both are at
function useVisit(within?: string): Visit {
  const router = useRouter();
  const [visit, setVisit] = useState(() => ({ no: 1, back: router.state.location.state.__TSR_key === returned }));
  useEffect(() => router.subscribe("onLoad", ({ fromLocation, toLocation, pathChanged, hrefChanged }) => {
    const left = pathChanged && !(within !== undefined && toLocation.hash !== "" && fromLocation?.pathname.startsWith(within) === true);
    if (!left && !is_over(fromLocation) && !is_over(toLocation)) {
      setVisit(({ no }) => ({ no: no + 1, back: hrefChanged && toLocation.state.__TSR_key === returned }));
    }
  }), [router, within]);
  const fresh = useMonland((s) => s.greeted || s.offline);
  return { ...visit, fresh };
}

// open: the path of the page beside this one; swaps: whether a path opens
// there, in the place of what it shows; list: the path of the list beside this
// page, which going back only leaves the page for
type Drawing = { piece: Piece; place: Drawable; mon: string; path?: string; visit?: Visit; open?: string; swaps?: (to: string) => boolean; list?: string; submon?: { id: string; state: unknown }; className?: string; wait?: ReactNode; fallback?: ReactNode; frame?: (drawn: ReactNode) => ReactNode; onFirst?: () => void };

// one archived, or not here yet, at rest
function FaceOf({ mon, submon, size }: { mon: string; submon: string; size: number }): ReactNode {
  const w = useSubmons(mon).find((x) => x.id === submon);
  return <span aria-hidden className="inline-flex shrink-0">{w === undefined ? <Face picture="" id={submon_seed(submon)} mood="idle" size={size} /> : <SubmonFace w={w} size={size} />}</span>;
}

export function Drawn({ piece, place, mon, path = "", visit, open, swaps, list, submon, className, wait = null, fallback = null, frame = (drawn) => drawn, onFirst }: Drawing): ReactNode {
  const loaded = useLoaded((s) => s[piece.addon]);
  const [crashed, setCrashed] = useState<typeof loaded>(undefined);
  const name = useMonland((s) => s.team.find((m) => m.id === mon)?.name ?? "");
  const put = useMonland((s) => (s.mon === mon ? s.puts.find((x) => x.addon === piece.addon)?.state : undefined) ?? null);
  const at = piece.src.replace(/\/piece\/.*/, "");
  const { addon } = piece;
  const page = base_of(piece, mon);
  const presses = (piece.press ?? []).join(" ");
  const base = place.startsWith("settings") ? "/settings/addon/" + addon : page;
  const led = submon?.id;
  const router = useRouter();
  const waits = wanting(useWaiting(mon));
  const Waits = useMemo(() => () => <Others mon={mon} addon={addon} />, [mon, addon]);
  const Answers = useMemo(() => ({ wait }: { wait: string }) => <ItsAnswers mon={mon} addon={addon} wait={wait} />, [mon, addon]);
  const Switch = useMemo(() => () => <AddonSwitch addon={addon} name={piece.name} icon={piece.icon} on />, [addon, piece.name, piece.icon]);
  const Its = useMemo(() => ({ submon: its, size }: { submon: string; size: number }) => <FaceOf mon={mon} submon={its} size={size} />, [mon]);
  const beside = place === "panel" && piece.needs === true;
  const monland = useMemo((): Api => ({ mon: { id: mon, name }, Markdown, Waits, Answers, Switch, Face: Its, view: viewer_open, note, open: ({ mon: of, submon: its }) => {
    if (!is_id("mon", of) || (its !== undefined && !is_id("submon", its))) {
      throw new Error("open takes the ids of a mon and of a submon of its.");
    }
    void (its === undefined ? router.navigate({ to: "/m/$mon", params: { mon: of } }) : router.navigate({ to: "/m/$mon/s/$submon", params: { mon: of, submon: its } }));
  }, go: (to, how = {}) => {
    if (beside && how.replace === true && (to === "" || to === NEEDS)) {
      void router.navigate({ to: ".", search: (s) => ({ ...s, needs: to === "" ? undefined : 1 }), replace: true });
      return;
    }
    if (how.back === true && list !== undefined) {
      void router.navigate({ href: base + list, replace: true });
      return;
    }
    if (how.back === true && router.history.canGoBack()) {
      router.history.back();
      return;
    }
    void router.navigate({ href: base + checked(to), replace: how.replace === true || how.back === true || swaps?.(to) === true });
  }, add: ({ path: to, label, name: its, answer }) => {
    ref_add(mon, { to: page + checked(to), text: label, name: its }, answer);
    void router.navigate({ to: "/m/$mon", params: { mon }, search: needs_of });
  }, call: async (what: unknown, input = {}) => {
    const called = String(what);
    const press = press_taken(addon);
    const asks = presses.split(" ").includes(called);
    if (asks && press !== null && !meant(press, JSON.stringify([called, input]))) {
      const why = press.away ? AWAY : EARLY;
      note(why, press.high);
      throw new Error(why);
    }
    const [, , kind, id] = at.split("/");
    const got = await api(kind === "previews" ? "/api/previews/:id/call" : "/api/addons/:id/call", { id, init: posting({ mon, name: called, input, submon: led, pressed: press !== null }) });
    if (!got.ok) {
      asks && note(failure(got));
      throw new Error(failure(got));
    }
    return got.data.text;
  } }), [at, base, page, addon, presses, mon, name, led, router, beside, swaps, list, Waits, Answers, Switch, Its]);
  if (loaded === undefined) {
    return wait;
  }
  const Part = loaded.module?.[EXPORT[place]];
  return Part === undefined || crashed === loaded ? fallback : frame(
    <Apart key={loaded.src} addon={piece.addon} className={className} wait={place === "menu" ? piece.name : wait} onFirst={onFirst} onCrash={(err) => {
      console.error("The addon " + piece.addon + "'s " + EXPORT[place] + " crashed:", err);
      place === "menu" && forget(piece.addon);
      setCrashed(loaded);
    }}><RouterContextProvider router={router}><Part monland={monland} state={submon === undefined ? put : submon.state} path={path} waits={waits} submon={led} visit={visit} open={open} /></RouterContextProvider></Apart>,
  );
}

function checked(path: unknown): string {
  if (typeof path !== "string" || !PATH.test(path)) {
    throw new Error("A path is what follows the page's address, such as /3 or ?all=1.");
  }
  return path;
}

function First({ onFirst }: { onFirst: (() => void) | undefined }): ReactNode {
  const first = useRef(onFirst);
  useLayoutEffect(() => first.current?.(), []);
  return null;
}

// a React root of its own: in the app's, a piece that waits hides the app,
// and one that throws as it leaves ends it
function Apart({ addon, className, wait, onFirst, onCrash, children }: { addon: AddonId; className: string | undefined; wait: ReactNode; onFirst: (() => void) | undefined; onCrash: (err: unknown) => void; children: ReactNode }): ReactNode {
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
  useLayoutEffect(() => root.current?.render(<><Suspense fallback={wait}>{children}</Suspense><First onFirst={onFirst} /></>), [wait, children, onFirst]);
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

const TOP_ROW = "flex items-center px-3 py-2 text-base pointer-coarse:min-h-11 *:grow [--row-gap:--spacing(3.5)] [&_svg]:text-act-ink";

// among the app's own places, as one of them
export function TopPieces({ mon }: { mon: string }): ReactNode {
  return usePieces("menu").filter((piece) => piece.top).map((piece) => (
    <Drawn key={piece.addon} piece={piece} place="menu" mon={mon} wait={<Held addon={piece.addon} list="menu" />} frame={(drawn) => (
      <Row piece={piece} list="menu" divider={null} className={TOP_ROW} link={(label) => <DropdownMenuItem className="absolute inset-0" label={piece.name} aria-labelledby={label} render={<Link to={base_of(piece, mon)} replace />} />}>{drawn}</Row>
    )} />
  ));
}

export function MenuPieces({ mon }: { mon: string }): ReactNode {
  return usePieces("menu").filter((piece) => !piece.top).map((piece) => (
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

export function PanelParts({ mon, held }: { mon: string; held: boolean }): ReactNode {
  const needs = useSearch({ strict: false, select: (s: Needs) => s.needs === 1 });
  return usePieces("panel").map((piece) => (
    <section key={piece.addon} aria-label={piece.name}>
      <Heading>{piece.places.includes("page") && !piece.top ? <Link to={base_of(piece, mon)} className="inline-flex items-center gap-1.5">{piece.name}<CaretRightIcon weight="bold" className="size-4 text-muted-foreground" /></Link> : piece.name}</Heading>
      {held ? <Drawn piece={piece} place="panel" mon={mon} path={needs && piece.needs ? NEEDS : ""} fallback={<Blank>{STOPPED}</Blank>} /> : null}
    </section>
  ));
}

export function SubmonParts({ mon, submon, puts }: { mon: string; submon: string; puts: Put[] }): ReactNode {
  return usePieces("submon").map((piece) => <Drawn key={piece.addon} piece={piece} place="submon" mon={mon} submon={{ id: submon, state: puts.find((x) => x.addon === piece.addon)?.state ?? null }} className="mx-[calc(var(--gut)+1.375rem)] mb-2" />);
}

export function SubmonLinks({ mon, links, archived }: { mon: string; links: Linked[]; archived: boolean }): ReactNode {
  const pieces = useMonland((s) => s.pieces);
  const shown = links.map((link) => ({ ...link, piece: pieces.find((x) => x.addon === link.addon) })).filter(({ piece }) => archived || piece?.places.includes("submon") !== true);
  return shown.map(({ piece, ...link }) => {
    const { addon, key } = link;
    const row = <><AddonIcon icon={piece?.icon} className="size-5 shrink-0 text-act-ink" /><span className="min-w-0 flex-1 font-semibold text-pretty wrap-anywhere"><LinkName link={link} mon={mon} /></span></>;
    const how = "mx-[calc(var(--gut)+1.375rem)] mb-2 flex min-h-11 items-center gap-2.5 rounded-2xl border border-border px-3.5 py-2.5";
    return piece?.places.includes("page") === true ? <Link key={addon} to={base_of(piece, mon) + "/" + key} className={how}>{row}<CaretRightIcon weight="bold" className="size-4 shrink-0 text-muted-foreground" /></Link> : <div key={addon} className={how}>{row}</div>;
  });
}

export function page_at(pieces: Piece[], mon: string, pathname: string): { piece: Piece; rest: string } | null {
  for (const piece of pieces) {
    const base = [base_of(piece, mon), base_of({ ...piece, address: null }, mon)].find((b) => pathname === b || pathname.startsWith(b + "/"));
    if (base !== undefined && piece.places.includes("page")) {
      const rest = pathname.slice(base.length);
      return { piece, rest: rest === "/" ? "" : rest };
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
  useLoaded((s) => (at === null ? undefined : s[at.piece.addon]));
  useHold(mon);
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
  const base = pathname.slice(0, pathname.length - rest.length);
  const path = rest + searchStr + (hash === "" ? "" : "#" + hash);
  const list = list_of(piece, path);
  if (list !== null) {
    return <Listed key={base} piece={piece} mon={mon} held={held} base={base} list={list} open={path === list ? null : path} />;
  }
  return (
    <section key={pathname} className="page barred">
      <Side piece={piece} mon={mon} held={held} path={path} back={rest === "" ? <Back to={"/m/" + mon} label="Back to the chat" /> : <Back to={base} label="Back" />} />
      <MonBar mon={mon} />
    </section>
  );
}

const place_of = (path: string) => path.replace(/[?#].*/, "");

// the path of the list that stands beside a page, as the addon says
function list_of({ addon, places }: Piece, path: string): string | null {
  const module = useLoaded.getState()[addon]?.module;
  try {
    const list = places.includes("beside") ? module?.beside?.(path) : null;
    return typeof list === "string" ? checked(list) : null;
  } catch (err) {
    console.error("The addon " + addon + "'s beside failed:", err);
    return null;
  }
}

type Sided = { piece: Piece; mon: string; held: boolean };

// a page and the list it is of: both on a wide screen, else the one that is
// open. Each keeps its place in the tree, and so what is typed in it, as the
// window changes
function Listed({ piece, mon, held, base, list, open }: Sided & { base: string; list: string; open: string | null }): ReactNode {
  const wide = useMedia(BESIDE);
  const swaps = useCallback((to: string) => list_of(piece, to) === list && to !== list, [piece, list]);
  const at = place_of(list);
  const drawn = { piece, mon, held };
  const back = <Back to={base} label="Back" />;
  return (
    <section className={Cn.cn("page barred", wide && "not-has-[>.bar]:pb-0!")} data-two={wide ? base : undefined}>
      <div className={Cn.cn("grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]", wide ? "grid-cols-[27rem_minmax(0,1fr)]" : "one grid-cols-[minmax(0,1fr)]")}>
        {!wide && open !== null ? null : (
          <div className={Cn.cn("flex min-h-0 min-w-0 flex-col", wide && "border-r border-border")}>
            <Side key={at} {...drawn} path={list} {...(wide ? { within: base, open: open ?? undefined, swaps } : {})} back={at === "" ? <Back to={"/m/" + mon} label="Back to the chat" /> : back} />
          </div>
        )}
        {!wide && open === null ? null : (
          <div className="flex min-h-0 min-w-0 flex-col">
            {open === null ? <p className="m-auto text-muted-foreground">Choose one to see it here.</p> : <Side key={place_of(open)} {...drawn} path={open} {...(wide ? { list } : { back })} />}
          </div>
        )}
      </div>
      <MonBar mon={mon} />
    </section>
  );
}

function Side({ piece, mon, held, path, back = null, within, open, swaps, list }: Sided & Pick<Drawing, "open" | "swaps" | "list"> & { path: string; back?: ReactNode; within?: string }): ReactNode {
  const visit = useVisit(within);
  const loading = <Spinner className="mx-auto mt-10 text-muted-foreground" />;
  const title = <h1>{piece.name}</h1>;
  const drawn = { piece, mon, path, swaps, list };
  return (
    <>
      <header className="head">
        {back}
        {piece.places.includes("head") ? held ? <Drawn {...drawn} place="head" className="flex min-w-0 flex-1 items-center gap-2" fallback={title} /> : null : title}
      </header>
      {held && piece.places.includes("lead") ? <Drawn {...drawn} place="lead" className="mx-(--gut) px-5.5" /> : null}
      <div className="scroll">
        {held ? <Drawn {...drawn} place="page" visit={visit} open={open} className="px-5.5 pt-1" wait={loading} fallback={<Blank>{"This page of " + piece.name + " stopped working. Open it again to try once more, or turn " + piece.name + " off in Settings."}</Blank>} /> : loading}
      </div>
      {held && piece.places.includes("foot") ? <Drawn {...drawn} place="foot" className="mx-(--gut) px-5.5" /> : null}
    </>
  );
}

export function AddonSettings({ addon }: { addon: string }): ReactNode {
  const { pathname, searchStr, hash } = useLocation();
  const piece = usePieces("settings").find((x) => x.addon === addon);
  const told = useMonland((s) => s.greeted);
  const mon = useMonland((s) => s.mon);
  const rest = pathname.slice(("/settings/addon/" + addon).length);
  const to = rest === "" ? "/settings" : "/settings/addon/" + addon;
  if (piece === undefined) {
    return <Bare key={pathname} to={to} title={told ? "Addon" : ""}>{told ? <Absent place="settings" its={(x) => x.id === addon} none={"There is no addon " + addon + " here."} /> : null}</Bare>;
  }
  const title = <h1>{piece.name}</h1>;
  const drawn = { piece, mon, path: rest + searchStr + (hash === "" ? "" : "#" + hash) };
  return (
    <section key={pathname} className="page">
      <header className="head">
        <Back to={to} label="Back" />
        {piece.places.includes("settings-head") ? <Drawn {...drawn} place="settings-head" className="flex min-w-0 flex-1 items-center gap-2" fallback={title} /> : title}
      </header>
      <div className="scroll">
        <Drawn {...drawn} place="settings" className="px-5.5 pt-1" wait={<Spinner className="mx-auto mt-10 text-muted-foreground" />} fallback={<Blank>{STOPPED}</Blank>} />
      </div>
      {piece.places.includes("settings-foot") ? <Drawn {...drawn} place="settings-foot" className="mx-(--gut) px-5.5" /> : null}
    </section>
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
  const row = rows?.find(its);
  return rows === null ? null : (
    <>
      {place === "settings" && row?.on === false ? <div className="px-5.5 pt-1"><AddonSwitch addon={row.id} name={row.name} icon={undefined} on={false} /></div> : null}
      <Blank>{absent(row, place) ?? none}</Blank>
    </>
  );
}

function absent(row: AddonRow | undefined, place: "page" | "settings"): string | null {
  if (row === undefined) {
    return null;
  }
  const what = place === "page" ? "page" : "settings screen";
  if (!row.on) {
    return row.name + " is off, so its " + what + " is too. You can turn it on " + (place === "page" ? "in Settings." : "here.");
  }
  return row.app?.places.includes(place) === true ? "This " + what + " of " + row.name + " can't be shown. Settings says why." : row.name + " has no " + what + ".";
}
