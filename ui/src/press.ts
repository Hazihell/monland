import type { AddonId } from "../../protocol/addon.ts";
import { useMonland } from "./monland.ts";
import { DOUBLE_CLICK, same } from "./settled.ts";

const CONTROL = "button, a, input, select, textarea, label, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=option], [role^=menuitem]";
const SPOTS = [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]];
const UNCOVERED = SPOTS.map(() => false);

type Stood = { at: DOMRect; covered: boolean[]; from: number };

type Word = { text: string; from: number; quick: number };

type Control = { box: Element; stood: Stood[]; own: Word[]; near: Word[]; pressed: { at: number; call: string | null } | null };

type Press = { on: AddonId | null; early: boolean; high: boolean; before: string | null; control: Control };

const BOXES = new Map<EventTarget, AddonId>();
let controls = new Map<Element, Control>();
let parts = new Map<Element, Word[] | null>();
let last_press = 0;
let due = false;
const REST_PER_LOOK = 5;
let next = 0;

const changes = new MutationObserver(look_soon);
// a button shown as its row is hovered, or moved by an animation, changes nothing in the document
const MOVES = 250;
let moves: ReturnType<typeof setInterval> | undefined;

export function own(el: Element, addon: AddonId): () => void {
  BOXES.set(el, addon);
  changes.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  moves ??= setInterval(look_soon, MOVES);
  look_soon();
  return () => {
    BOXES.delete(el);
    if (BOXES.size === 0) {
      changes.disconnect();
      clearInterval(moves);
      moves = undefined;
      controls = new Map();
      parts = new Map();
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
  const gone = new Map([...controls].flatMap(([el, c]) => (el.isConnected ? [] : [[spot_of(el, c.stood[c.stood.length - 1].at), c]])));
  const read: typeof parts = new Map();
  const seen: typeof controls = new Map();
  for (const box of watched()) {
    for (const el of controls_in(box)) {
      const at = place_of(el);
      const redrawn = gone.size === 0 ? undefined : gone.get(spot_of(el, at));
      const was = controls.get(el) ?? (redrawn?.box === box ? redrawn : undefined);
      seen.set(el, { box, stood: stands(el, at, now, was?.stood ?? []), own: reads([own_words(el)], now, was?.own), near: near_words(el, box, now, read, was?.near), pressed: was?.pressed ?? null });
    }
  }
  [controls, parts] = [seen, read];
  const over = performance.now();
  next = over + REST_PER_LOOK * (over - now);
}

function controls_in(root: Element | ShadowRoot): Element[] {
  return [...root.querySelectorAll(CONTROL), ...[...root.querySelectorAll("*")].flatMap(({ shadowRoot }) => (shadowRoot === null ? [] : controls_in(shadowRoot)))];
}

function spot_of(el: Element, at: DOMRect): string {
  return [el.tagName, ...[at.left, at.top, at.right, at.bottom].map(Math.round)].join();
}

// what has display: contents has no place of its own
function place_of(el: Element): DOMRect {
  const at = el.getBoundingClientRect();
  if (at.width > 0 || at.height > 0) {
    return at;
  }
  const inside = document.createRange();
  inside.selectNodeContents(el);
  return inside.getBoundingClientRect();
}

function stands(el: Element, at: DOMRect, now: number, was: Stood[]): Stood[] {
  const [left, top, right, bottom] = [Math.max(at.left, 0), Math.max(at.top, 0), Math.min(at.right, innerWidth), Math.min(at.bottom, innerHeight)];
  const root = left < right && top < bottom ? el.getRootNode() : null;
  const covered = root instanceof Document || root instanceof ShadowRoot ? SPOTS.map(([x, y]) => {
    const over = root.elementFromPoint(left + x * (right - left), top + y * (bottom - top));
    return over !== null && !el.contains(over) && !over.contains(el);
  }) : UNCOVERED;
  const last = was.at(-1);
  const still = last !== undefined && last.at.left === at.left && last.at.top === at.top && last.at.right === at.right && last.at.bottom === at.bottom && last.covered.every((x, n) => x === covered[n]);
  const all = still ? was : [...was, { at, covered, from: now }];
  return all.length === 1 ? all : all.slice(Math.max(0, all.findLastIndex(({ from }) => from <= now - DOUBLE_CLICK)));
}

function own_words(el: Element): string {
  return [el.getAttribute("aria-label"), el instanceof HTMLInputElement && ["submit", "button"].includes(el.type) ? el.value : null, el.textContent].join(" ");
}

// those of the nearest part around it that says more than buttons do, which tell what it is for
function near_words(el: Element, box: Element, now: number, read: typeof parts, was: Word[] | undefined): Word[] {
  for (let at: Element | null = el; at !== null && at !== box;) {
    at = at.parentElement ?? host_of(at);
    if (at !== null && !read.has(at)) {
      read.set(at, [...at.childNodes].some(says) ? reads(texts_in(at), now, parts.get(at) ?? was) : null);
    }
    const words = at === null ? null : read.get(at) ?? null;
    if (words !== null) {
      return words;
    }
  }
  return [];
}

function host_of(el: Element): Element | null {
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

function says(node: Node): boolean {
  return node instanceof Element ? !node.matches(CONTROL) && [...node.childNodes].some(says) : node instanceof Text && node.data.trim() !== "";
}

function texts_in(el: Element): string[] {
  const all: string[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walk.nextNode() !== null) {
    all.push(walk.currentNode.textContent ?? "");
  }
  return all;
}

// words that change again and again, such as a clock's, are told from those that rested
const REST = 3000;
const RUNNING = 3;

function reads(texts: string[], now: number, was: Word[] | undefined): Word[] {
  return [String(texts.length), ...texts].map((text, n) => {
    const last = was?.[n] ?? was?.[0];
    if (last?.text === text) {
      return last;
    }
    const rested = last === undefined || now - last.from >= REST;
    return { text, from: now, quick: rested ? 0 : last.quick + (last_press < last.from ? 1 : 0) };
  });
}

function steady(ev: MouseEvent, { stood, own, near }: Control): boolean {
  const now = stood[stood.length - 1];
  const by_key = ev.detail === 0;
  const fits = ({ at, covered }: Stood) => {
    const under_finger = same(at, now.at) || (ev.clientX >= at.left && ev.clientX <= at.right && ev.clientY >= at.top && ev.clientY <= at.bottom);
    return (by_key || under_finger) && covered.every((was, n) => !was || now.covered[n] || (!by_key && n !== nearest(ev, at)));
  };
  return stood.every(fits) && [...own, ...near].every(({ from, quick }) => quick >= RUNNING || ev.timeStamp - from >= DOUBLE_CLICK);
}

function nearest({ clientX, clientY }: MouseEvent, at: DOMRect): number {
  const far = SPOTS.map(([x, y]) => Math.hypot(at.left + x * at.width - clientX, at.top + y * at.height - clientY));
  return far.indexOf(Math.min(...far));
}

let press: Press | null = null;
let label: HTMLLabelElement | null = null;

// The browser marks the events of its user, and this hears each before any
// piece's code, being here before it.
window.addEventListener("click", (ev) => {
  // a press on a label clicks what it is for too
  if (!ev.isTrusted || (label !== null && label.control === ev.composedPath()[0])) {
    return;
  }
  press = pressed(ev);
  label = ev.composedPath().find((el) => el instanceof HTMLLabelElement) ?? null;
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
  const { at } = control.stood[control.stood.length - 1];
  const before = control.pressed !== null && ev.timeStamp - control.pressed.at < DOUBLE_CLICK ? control.pressed.call : null;
  control.pressed = { at: ev.timeStamp, call: before };
  return { on: BOXES.get(box) ?? null, early: !steady(ev, control), high: at.top + at.bottom < innerHeight, before, control };
}

export function press_taken(addon: AddonId): Press | null {
  const own = press?.on === addon ? press : null;
  press = own === null ? press : null;
  return own;
}

export function meant({ early, before, control }: Press, call: string): boolean {
  if (early || (before !== null && before !== call)) {
    return false;
  }
  last_press = control.pressed?.at ?? 0;
  control.pressed = { at: last_press, call };
  return true;
}
