import type { AddonId } from "../../protocol/addon.ts";
import { useMonland } from "./monland.ts";
import { DOUBLE_CLICK, DOUBLE_PLACE, same } from "./settled.ts";

const CONTROL = "button, a, input, select, textarea, label, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=option], [role^=menuitem]";
const SPOTS = [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]];
const UNCOVERED = SPOTS.map(() => false);

type Stood = { at: DOMRect; covered: boolean[]; what: string | null; from: number };

type Control = { spot: string; stood: Stood[]; pressed: { at: number; call: string | null } | null };

type Press = { on: AddonId | null; early: boolean; high: boolean; before: Control["pressed"]; control: Control };

const BOXES = new Map<EventTarget, AddonId>();
let controls = new Map<Element, Control>();
// what stood in each part that holds a control
let children = new Map<Node, Node[]>();
let due = false;
const REST_PER_LOOK = 5;
let next = 0;

const watch = new MutationObserver(look_soon);
// a button shown as its row is hovered, or moved by an animation, changes nothing in the document
const MOVES = 250;
let moves: ReturnType<typeof setInterval> | undefined;

export function own(el: Element, addon: AddonId): () => void {
  BOXES.set(el, addon);
  watch.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  moves ??= setInterval(look_soon, MOVES);
  look_soon();
  return () => {
    BOXES.delete(el);
    if (BOXES.size === 0) {
      watch.disconnect();
      clearInterval(moves);
      moves = undefined;
      controls = new Map();
      children = new Map();
    }
  };
}

window.addEventListener("scroll", look_soon, { capture: true, passive: true });

function look_soon(): void {
  if (due || watched().length === 0) {
    return;
  }
  due = true;
  const wait = next - performance.now();
  wait > 0 ? setTimeout(() => requestAnimationFrame(look), wait) : requestAnimationFrame(look);
}

function watched(): Element[] {
  const asks = new Set(useMonland.getState().pieces.flatMap((piece) => ((piece.press ?? []).length === 0 ? [] : [piece.addon])));
  return [...BOXES].flatMap(([box, addon]) => (box instanceof Element && asks.has(addon) ? [box] : []));
}

function look(): void {
  due = false;
  const now = performance.now();
  const gone = new Map([...controls].flatMap(([el, c]) => (el.isConnected ? [] : [[c.spot, { el, c }]])));
  const alike = new Map<Node, Node[] | null>();
  const seen: typeof controls = new Map();
  const holding: typeof children = new Map();
  for (const box of watched()) {
    for (const el of controls_in(box)) {
      const at = place_of(el);
      const spot = spot_of(el, at);
      const what = (el.closest("label[data-press]") ?? el).getAttribute("data-press");
      const old = gone.get(spot);
      const was = controls.get(el) ?? (old !== undefined && (what !== null || redrawn(old.el, el, alike)) ? old.c : undefined);
      seen.set(el, { spot, stood: stands(el, at, what, now, was?.stood ?? []), pressed: was?.pressed ?? null });
      for (let part = el.parentElement; part !== null && box.contains(part) && !holding.has(part); part = part.parentElement) {
        holding.set(part, [...part.childNodes]);
      }
    }
  }
  controls = seen;
  children = holding;
  const over = performance.now();
  next = over + REST_PER_LOOK * (over - now);
}

function last_of({ stood }: Control): Stood {
  return stood[stood.length - 1];
}

// whether el came in old's place with all around it as it was
function redrawn(old: Element, el: Element, alike: Map<Node, Node[] | null>): boolean {
  let part: Node = el;
  while (part.parentNode !== null && !children.has(part.parentNode)) {
    part = part.parentNode;
  }
  const within = part.parentNode;
  const then = within === null ? undefined : children.get(within);
  if (within === null || then === undefined) {
    return false;
  }
  if (!alike.has(within)) {
    const now = [...within.childNodes];
    alike.set(within, now.length === then.length && now.every((x, n) => x === then[n] || html_of(x) === html_of(then[n])) ? now : null);
  }
  const now = alike.get(within) ?? [];
  return then[now.indexOf(part)] === old.getRootNode();
}

function html_of(x: Node): string | null {
  return x instanceof Element ? x.outerHTML : x.textContent;
}

function controls_in(root: Element | ShadowRoot): Element[] {
  return [...root.querySelectorAll(CONTROL), ...[...root.querySelectorAll("*")].flatMap(({ shadowRoot }) => (shadowRoot === null ? [] : controls_in(shadowRoot)))];
}

function spot_of(el: Element, at = place_of(el)): string {
  return [el.tagName, Math.round(at.left), Math.round(at.top)].join();
}

// what has display: contents has no place of its own
function place_of(el: Element): DOMRect {
  const at = el.getBoundingClientRect();
  if (at.width > 0 || at.height > 0) {
    return el.checkVisibility({ visibilityProperty: true }) ? at : new DOMRect();
  }
  const inside = document.createRange();
  inside.selectNodeContents(el);
  return inside.getBoundingClientRect();
}

function stands(el: Element, at: DOMRect, what: string | null, now: number, was: Stood[]): Stood[] {
  const [left, top, right, bottom] = [Math.max(at.left, 0), Math.max(at.top, 0), Math.min(at.right, innerWidth), Math.min(at.bottom, innerHeight)];
  const root = left < right && top < bottom ? el.getRootNode() : null;
  const covered = root instanceof Document || root instanceof ShadowRoot ? SPOTS.map(([x, y]) => {
    const over = root.elementFromPoint(left + x * (right - left), top + y * (bottom - top));
    return over !== null && !el.contains(over) && !over.contains(el);
  }) : UNCOVERED;
  const last = was.at(-1);
  const still = last !== undefined && last.what === what && last.at.left === at.left && last.at.top === at.top && last.at.right === at.right && last.at.bottom === at.bottom && last.covered.every((x, n) => x === covered[n]);
  const all = still ? was : [...was, { at, covered, what, from: now }];
  return all.length === 1 ? all : all.slice(Math.max(0, all.findLastIndex(({ from }) => from <= now - DOUBLE_CLICK)));
}

function steady(ev: MouseEvent, el: Element, control: Control): boolean {
  const now = last_of(control);
  const by_key = ev.detail === 0;
  const fits = ({ at, covered, what }: Stood) => {
    const under_finger = same(at, now.at) || (ev.clientX >= at.left && ev.clientX <= at.right && ev.clientY >= at.top && ev.clientY <= at.bottom);
    return what === now.what && (by_key || under_finger) && covered.every((was, n) => !was || now.covered[n] || (!by_key && n !== nearest(ev, at)));
  };
  return ev.timeStamp - control.stood[0].from >= DOUBLE_CLICK && control.stood.every(fits) && !doubles(ev, el);
}

function nearest({ clientX, clientY }: MouseEvent, at: DOMRect): number {
  const far = SPOTS.map(([x, y]) => Math.hypot(at.left + x * at.width - clientX, at.top + y * at.height - clientY));
  return far.indexOf(Math.min(...far));
}

type Down = { el: Element; spot: string; x: number; y: number; at: number };
let downs: Down[] = [];

window.addEventListener("pointerdown", (ev) => {
  const el = ev.composedPath().find((x) => x instanceof Element && x.matches(CONTROL)) ?? ev.target;
  if (ev.isTrusted && el instanceof Element) {
    downs = [...downs.filter(({ at }) => ev.timeStamp - at < DOUBLE_CLICK), { el, spot: spot_of(el), x: ev.clientX, y: ev.clientY, at: ev.timeStamp }];
  }
}, true);

// whether what the user pressed at this spot just before has gone from it
function doubles(ev: MouseEvent, on: Element): boolean {
  return downs.some(({ el, spot, x, y, at }) => el !== on && ev.timeStamp - at < DOUBLE_CLICK && Math.hypot(x - ev.clientX, y - ev.clientY) <= DOUBLE_PLACE && !there(el, spot, x, y));
}

function there(el: Element, spot: string, x: number, y: number): boolean {
  if (el.isConnected && spot_of(el) === spot) {
    return true;
  }
  const root = el.getRootNode();
  let at = (root instanceof ShadowRoot ? root : document).elementFromPoint(x, y);
  while (at !== null && at !== el && spot_of(at) !== spot) {
    at = at.parentElement;
  }
  return at !== null;
}

// a key held down clicks again and again, and only the first is a press
let repeats = false;
for (const kind of ["keydown", "keyup"] as const) {
  window.addEventListener(kind, (ev) => {
    repeats = ev.repeat;
  }, true);
}

let press: Press | null = null;
let label: HTMLLabelElement | null = null;

// The browser marks the events of its user, and this hears each before any
// piece's code, being here before it.
window.addEventListener("click", (ev) => {
  // a press on a label clicks what it is for too
  if (!ev.isTrusted || (repeats && ev.detail === 0) || (label !== null && label.control === ev.composedPath()[0])) {
    return;
  }
  press = pressed(ev);
  label = ev.composedPath().find((x) => x instanceof HTMLLabelElement) ?? null;
  setTimeout(() => {
    [press, label] = [null, null];
  });
}, true);

function pressed(ev: MouseEvent): Press | null {
  const path = ev.composedPath();
  const first = path.findIndex((x) => x instanceof Element && x.matches(CONTROL));
  const box = path.slice(first).find((x) => BOXES.has(x));
  const el = path[first];
  if (first === -1 || box === undefined || !(el instanceof Element)) {
    return null;
  }
  look();
  const control = controls.get(el);
  if (control === undefined) {
    return null;
  }
  const { at } = last_of(control);
  const before = control.pressed !== null && ev.timeStamp - control.pressed.at < DOUBLE_CLICK ? control.pressed : null;
  control.pressed = { at: ev.timeStamp, call: before?.call ?? null };
  return { on: BOXES.get(box) ?? null, early: !steady(ev, el, control), high: at.top + at.bottom < innerHeight, before, control };
}

export function press_taken(addon: AddonId): Press | null {
  const own = press?.on === addon ? press : null;
  press = own === null ? press : null;
  return own;
}

export function meant({ early, before, control }: Press, call: string): boolean {
  if (early || (before !== null && before.call !== call)) {
    // a refused press starts no new wait
    control.pressed = before ?? control.pressed;
    return false;
  }
  control.pressed = { at: control.pressed?.at ?? 0, call };
  return true;
}
