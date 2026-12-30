import type { AddonId } from "../../protocol/addon.ts";
import { useMonland } from "./monland.ts";
import { DOUBLE_CLICK, same } from "./settled.ts";

const CONTROL = "button, a, input, select, textarea, label, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=option], [role^=menuitem]";
const SPOTS = [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]];

type Stood = { at: DOMRect; covered: boolean[]; what: string | null; from: number };

type Control = { spot: string; stood: Stood[]; pressed: { at: number; call: string | null } | null };

type Press = { on: AddonId | null; early: boolean; away: boolean; high: boolean; before: Control["pressed"]; control: Control };

const BOXES = new Map<EventTarget, AddonId>();
const controls = new Map<Element, Control>();
let due = false;
let looking = false;
const REST_PER_LOOK = 5;
const SLICE = 5;
let next = 0;
let resting: ReturnType<typeof setTimeout> | undefined;
// what a piece just drawn shows is new to the user from now on, not once the
// page has rested from its look at what was there before
let drawn = false;

const watch = new MutationObserver(look_soon);
// a button shown as its row is hovered, or moved by an animation, changes nothing in the document
const MOVES = 250;
let moves: ReturnType<typeof setInterval> | undefined;

export function own(el: Element, addon: AddonId): () => void {
  BOXES.set(el, addon);
  watch.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  moves ??= setInterval(look_soon, MOVES);
  drawn = true;
  if (resting !== undefined) {
    clearTimeout(resting);
    look_next();
  }
  look_soon();
  return () => {
    BOXES.delete(el);
    if (BOXES.size === 0) {
      watch.disconnect();
      clearInterval(moves);
      moves = undefined;
      controls.clear();
    }
  };
}

window.addEventListener("scroll", look_soon, { capture: true, passive: true });

function look_soon(): void {
  if (!due && watched().length > 0) {
    due = true;
    looking || look_next();
  }
}

// once the frame is painted, and a little at a time: a look at many controls
// would hold up the page
function look_next(): void {
  resting = setTimeout(() => {
    resting = undefined;
    requestAnimationFrame(() => setTimeout(look));
  }, drawn ? 0 : next - performance.now());
}

function watched(): Element[] {
  const asks = new Set(useMonland.getState().pieces.flatMap((piece) => ((piece.press ?? []).length === 0 ? [] : [piece.addon])));
  return [...BOXES].flatMap(([box, addon]) => (box instanceof Element && asks.has(addon) ? [box] : []));
}

function look(): void {
  [due, looking, drawn] = [false, true, false];
  const gone = gone_by_spot();
  const before = [...controls.keys()];
  const all = watched().flatMap(controls_in);
  let [at, spent] = [0, 0];
  const slice = () => {
    const from = performance.now();
    while (at < all.length && performance.now() - from < SLICE) {
      const el = all[at++];
      el.isConnected && look_at(el, gone);
    }
    spent += performance.now() - from;
    if (at < all.length) {
      setTimeout(slice);
      return;
    }
    const found = new Set(all);
    before.forEach((el) => found.has(el) || controls.delete(el));
    looking = false;
    next = performance.now() + REST_PER_LOOK * spent;
    due && look_next();
  };
  slice();
}

function gone_by_spot(): Map<string, Control> {
  return new Map([...controls].flatMap(([el, c]) => (el.isConnected ? [] : [[c.spot, c]])));
}

function look_at(el: Element, gone: Map<string, Control>): Control {
  const at = place_of(el);
  const spot = spot_of(el, at);
  const what = (el.closest("label[data-press]") ?? el).getAttribute("data-press");
  const was = controls.get(el) ?? (what === null ? undefined : gone.get(spot));
  const control = { spot, stood: stands(el, at, what, performance.now(), was?.stood ?? []), pressed: was?.pressed ?? null };
  controls.set(el, control);
  return control;
}

function last_of({ stood }: Control): Stood {
  return stood[stood.length - 1];
}

function controls_in(root: Element | ShadowRoot): Element[] {
  // the window hears nothing of the focus that moves within a shadow root
  root instanceof ShadowRoot && root.addEventListener("focus", focused, true);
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
  }) : SPOTS.map(() => false);
  const last = was.at(-1);
  const still = last !== undefined && last.what === what && last.at.left === at.left && last.at.top === at.top && last.at.right === at.right && last.at.bottom === at.bottom && last.covered.every((x, n) => x === covered[n]);
  const all = still ? was : [...was, { at, covered, what, from: now }];
  return all.length === 1 ? all : all.slice(Math.max(0, all.findLastIndex(({ from }) => from <= now - DOUBLE_CLICK)));
}

function steady(ev: MouseEvent, el: Element, control: Control): boolean {
  const now = last_of(control);
  const by_key = ev.detail === 0;
  const fits = ({ at, covered, what }: Stood) => what === now.what && (by_key || ((same(at, now.at) || holds(at, ev)) && covered.every((was, n) => !was || now.covered[n] || n !== nearest(ev, at))));
  return ev.timeStamp - control.stood[0].from >= DOUBLE_CLICK && control.stood.every(fits) && !(by_key ? held.size > 0 && ev.timeStamp - focus.since < DOUBLE_CLICK : doubles(ev, el));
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
    sends((to) => to === el);
  }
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
  const root = el.getRootNode();
  return (el.isConnected && spot_of(el) === spot) || (root instanceof ShadowRoot ? root : document).elementsFromPoint(x, y).some((at) => at === el || spot_of(at) === spot);
}

// Enter held down clicks again and again, and only the first is a press
let repeats = false;
// empty at a click with no key and no pointer, as some screen readers make
const held = new Map<string, ReturnType<typeof setTimeout> | undefined>();
// where the focus may go by the user's last key or press, until the next frame
let goes: ((to: Element) => boolean) | null = null;
// since: when it came there, if not by the user
let focus: { on: Element | null; since: number } = { on: null, since: -Infinity };
const TEXT = ":read-write";
let typed = -Infinity;
// where the user is by their own doing, or whose field they write in: an
// addon, null for a field of Monland's own, undefined for the rest of it
let whose: AddonId | null | undefined;

function whose_is(el: Element | null): typeof whose {
  let at: Node | null = el;
  while (at !== null && !BOXES.has(at)) {
    at = at instanceof ShadowRoot ? at.host : at.parentNode;
  }
  return at === null ? (el?.matches(TEXT) === true ? null : undefined) : BOXES.get(at);
}

window.addEventListener("keydown", (ev) => {
  repeats = ev.repeat && ev.key === "Enter";
  const presses = ev.key === "Enter" || ev.key === " ";
  const writes = focus.on?.matches(TEXT) === true;
  const letter = ev.key.length === 1 && (writes || !presses);
  if (presses) {
    clearTimeout(held.get(ev.key));
    held.set(ev.key, undefined);
  }
  const tabs = ev.isTrusted && ev.key === "Tab" && !ev.isComposing && !ev.ctrlKey;
  // it may pick from the field's list, and stay there
  whose = tabs ? whose_is(document.activeElement) : whose;
  sends(presses ? null : (to) => !writes || tabs || (whose_is(to) === whose_is(focus.on) && (!letter || to.matches(TEXT))));
  // who types on didn't see the focus go. After a pause or an Enter, what they
  // type in a field is meant for it
  if (letter && focus.since > -Infinity) {
    focus.since = writes && ev.timeStamp - typed >= DOUBLE_CLICK ? -Infinity : ev.timeStamp;
  }
  typed = letter ? ev.timeStamp : presses ? -Infinity : typed;
}, true);
// dictation and some keyboards send a form with no key
window.addEventListener("beforeinput", () => held.has("Enter") || held.set("Enter", setTimeout(() => held.delete("Enter"))), true);
window.addEventListener("keyup", ({ key }) => held.has(key) && held.set(key, setTimeout(() => held.delete(key))), true);
window.addEventListener("focus", focused, true);
// back in the window, the focus that had been there counts as before
window.addEventListener("focus", ({ target, timeStamp }) => target === window && sends((to) => to === focus.on && timeStamp - focus.since >= DOUBLE_CLICK));

function sends(to: typeof goes): void {
  goes = to;
  requestAnimationFrame(() => setTimeout(() => (goes = null)));
}

function focused(ev: Event): void {
  const [on] = ev.composedPath();
  if (on instanceof Element) {
    const was = focus.on?.isConnected === false && !controls.has(on) ? controls.get(focus.on) : undefined;
    const anew = was !== undefined && was.spot === spot_of(on) && last_of(was).what === (on.getAttribute("data-press") ?? "");
    const by_user = goes?.(on) === true;
    const at = whose_is(on);
    const now = by_user && at !== whose_is(focus.on) ? at : whose;
    focus = { on, since: by_user ? -Infinity : anew ? focus.since : ev.timeStamp };
    whose = at === null || (now === undefined && on.matches(TEXT)) ? at : now;
  }
}

function by_held_key(ev: MouseEvent): boolean {
  return ev.detail === 0 && held.size > 0;
}

let press: Press | null = null;
let label: HTMLLabelElement | null = null;

// The browser marks the events of its user, and this hears each before any
// piece's code, being here before it.
window.addEventListener("click", (ev) => {
  if (ev.isTrusted && !by_held_key(ev)) {
    went(ev);
  }
  // a press on a label clicks what it is for too
  if (!ev.isTrusted || (repeats && ev.detail === 0) || (label !== null && label.control === ev.composedPath()[0])) {
    return;
  }
  press = pressed(ev);
  label = ev.composedPath().find((x) => x instanceof HTMLLabelElement) ?? null;
  setTimeout(() => ([press, label] = [null, null]));
}, true);

function went(ev: MouseEvent): void {
  const [on] = ev.composedPath();
  const at = on instanceof Element ? whose_is(on) : undefined;
  const here = whose_is(document.activeElement);
  // a button may leave the focus where it is, as those by the chat's field do
  whose = here === undefined || here === at ? at : whose;
  focus.since = focus.on !== null && ev.composedPath().includes(focus.on) ? -Infinity : focus.since;
}

function pressed(ev: MouseEvent): Press | null {
  const path = ev.composedPath();
  const first = path.findIndex((x) => x instanceof Element && x.matches(CONTROL));
  const box = path.slice(first).find((x) => BOXES.has(x));
  const el = path[first];
  if (box === undefined || !(el instanceof Element) || !watched().some((x) => x === box)) {
    return null;
  }
  const control = look_at(el, gone_by_spot());
  const { at } = last_of(control);
  const before = control.pressed !== null && ev.timeStamp - control.pressed.at < DOUBLE_CLICK ? control.pressed : null;
  control.pressed = { at: ev.timeStamp, call: before?.call ?? null };
  return { on: BOXES.get(box) ?? null, early: !steady(ev, el, control), away: by_held_key(ev) && whose !== undefined && whose !== whose_is(el), high: at.top + at.bottom < innerHeight, before, control };
}

export function press_taken(addon: AddonId): Press | null {
  const own = press?.on === addon ? press : null;
  press = own === null ? press : null;
  return own;
}

export function meant({ early, away, before, control }: Press, call: string): boolean {
  if (early || away || (before !== null && before.call !== call)) {
    // a refused press starts no new wait
    control.pressed = before ?? control.pressed;
    return false;
  }
  control.pressed = { at: control.pressed?.at ?? 0, call };
  return true;
}
