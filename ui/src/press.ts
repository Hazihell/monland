import type { AddonId } from "../../protocol/addon.ts";
import { useMonland } from "./monland.ts";
import { DOUBLE_CLICK, same } from "./settled.ts";

const CONTROL = "button, a, input, select, textarea, label, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=option], [role^=menuitem]";
const SPOTS = [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]];
const UNCOVERED = SPOTS.map(() => false);

type Stood = { at: DOMRect; covered: boolean[]; what: string | null; from: number };

// first: what it was before it was drawn anew
type Control = { first: Element; spot: string; stood: Stood[]; pressed: { at: number; call: string | null } | null };

type Press = { on: AddonId | null; early: boolean; high: boolean; before: Control["pressed"]; control: Control };

const BOXES = new Map<EventTarget, AddonId>();
let controls = new Map<Element, Control>();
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
  const gone = new Map([...controls].flatMap(([el, c]) => (el.isConnected ? [] : [[c.spot, c]])));
  const seen: typeof controls = new Map();
  for (const box of watched()) {
    for (const el of controls_in(box)) {
      const at = place_of(el);
      const spot = spot_of(el, at);
      const what = (el.closest("label[data-press]") ?? el).getAttribute("data-press");
      const was = controls.get(el) ?? (what === null ? undefined : gone.get(spot));
      seen.set(el, { first: was?.first ?? el, spot, stood: stands(el, at, what, now, was?.stood ?? []), pressed: was?.pressed ?? null });
    }
  }
  controls = seen;
  const over = performance.now();
  next = over + REST_PER_LOOK * (over - now);
}

function last_of({ stood }: Control): Stood {
  return stood[stood.length - 1];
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
  const fits = ({ at, covered, what }: Stood) => what === now.what && (by_key || same(at, now.at) || holds(at, ev))
    && covered.every((was, n) => !was || now.covered[n] || (!by_key && n !== nearest(ev, at)));
  return ev.timeStamp - control.stood[0].from >= DOUBLE_CLICK && control.stood.every(fits) && !(by_key ? strays(ev, el) : doubles(ev, el));
}

function holds(at: DOMRect, { clientX, clientY }: MouseEvent): boolean {
  return clientX >= at.left && clientX <= at.right && clientY >= at.top && clientY <= at.bottom;
}

function nearest({ clientX, clientY }: MouseEvent, at: DOMRect): number {
  const far = SPOTS.map(([x, y]) => Math.hypot(at.left + x * at.width - clientX, at.top + y * at.height - clientY));
  return far.indexOf(Math.min(...far));
}

type Down = { el: Element; spot: string; on: DOMRect; x: number; y: number; at: number; pointer: number };
let downs: Down[] = [];
// as far as the second tap of a double tap lands from the first, and less than the next button is away
const DRIFT = 20;

window.addEventListener("pointerdown", (ev) => {
  const el = ev.composedPath().find((x) => x instanceof Element && x.matches(CONTROL)) ?? ev.target;
  if (ev.isTrusted && el instanceof Element) {
    downs = [...downs.filter(({ at }) => ev.timeStamp - at < DOUBLE_CLICK), { el, spot: spot_of(el), on: place_of(el), x: ev.clientX, y: ev.clientY, at: ev.timeStamp, pointer: ev.pointerId }];
  }
  key = null;
}, true);
// a finger that scrolls the page presses nothing
window.addEventListener("pointercancel", (ev) => {
  downs = downs.filter(({ pointer }) => pointer !== ev.pointerId);
}, true);

// whether what the user pressed at this spot just before has gone from it
function doubles(ev: MouseEvent, pressed: Element): boolean {
  return downs.some(({ el, spot, on, x, y, at }) => el !== pressed && ev.timeStamp - at < DOUBLE_CLICK && (holds(on, ev) || Math.hypot(x - ev.clientX, y - ev.clientY) <= DRIFT) && !there(el, spot, x, y));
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

// Enter held down clicks again and again, and only the first is a press
let repeats = false;
// the last Enter or Space, what it went to, and what one just before it did,
// with no other key and no pointer since: the user goes on by one of those
let key: { on: EventTarget; at: number; after: EventTarget | null } | null = null;
window.addEventListener("keydown", (ev) => {
  repeats = ev.repeat && ev.key === "Enter";
  if (!ev.repeat) {
    const after = key !== null && ev.timeStamp - key.at < DOUBLE_CLICK ? key.on : null;
    key = ev.key === "Enter" || ev.key === " " ? { on: first_of(ev.composedPath()[0]), at: ev.timeStamp, after } : null;
  }
}, true);

function first_of(x: EventTarget): EventTarget {
  return (x instanceof Element ? controls.get(x)?.first : undefined) ?? x;
}

// whether the addon moved the focus here as the key went down, or between two
// quick presses of one. Enter in a field presses its form's button without it
function strays(ev: MouseEvent, el: Element): boolean {
  if (key === null || ev.timeStamp - key.at >= DOUBLE_CLICK) {
    return false;
  }
  // drawn anew just before the key went down, it was not known yet
  key.on = first_of(key.on);
  return (key.after !== null && key.after !== key.on) || (el.matches(":focus") && first_of(el) !== key.on);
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
