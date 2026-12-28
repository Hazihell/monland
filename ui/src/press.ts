import type { AddonId } from "../../protocol/addon.ts";
import { useMonland } from "./monland.ts";
import { DOUBLE_CLICK, same, uncovered } from "./settled.ts";

const CONTROL = "button, a, input, select, textarea, label, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=option], [role^=menuitem]";

type Stood = { at: DOMRect; covered: boolean; from: number };

// last: what it was pressed for, and when that was answered
type Control = { box: Element; stood: Stood[]; last: { words: string; what: string | null; at: number } | null };

type Press = { on: AddonId | null; at: number; steady: boolean; control: Control };

const BOXES = new Map<Element, AddonId>();
let controls = new Map<Element, Control>();
let due = false;
// a look at many controls takes a slow phone a while, and all it does then waits
const RESTS = 10;
let next = 0;

const changes = new MutationObserver(look_soon);

// el and all in it is this addon's, until the function it gives is called
export function owned(el: Element, addon: AddonId): () => void {
  BOXES.set(el, addon);
  changes.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  look_soon();
  return () => {
    BOXES.delete(el);
    if (BOXES.size === 0) {
      changes.disconnect();
      controls = new Map();
    }
  };
}

function look_soon(): void {
  if (due || watched().length === 0) {
    return;
  }
  due = true;
  const wait = next - performance.now();
  wait > 0 ? setTimeout(() => requestAnimationFrame(look), wait) : requestAnimationFrame(look);
}

function watched(): Element[] {
  const asks = new Set(useMonland.getState().pieces.flatMap((piece) => (piece.press.length > 0 ? [piece.addon] : [])));
  return [...BOXES].flatMap(([box, addon]) => (asks.has(addon) ? [box] : []));
}

for (const kind of ["scroll", "resize", "load", "transitionend", "animationend"]) {
  window.addEventListener(kind, look_soon, { capture: true, passive: true });
}

function look(): void {
  due = false;
  const now = performance.now();
  const gone = new Map([...controls].flatMap(([el, c]) => (el.isConnected ? [] : [[drawn_as(el, c.stood[c.stood.length - 1].at), c]])));
  const seen = new Map<Element, Control>();
  for (const box of watched()) {
    for (const el of box.querySelectorAll(CONTROL)) {
      const at = el.getBoundingClientRect();
      if (at.width > 0 && at.height > 0 && at.right > 0 && at.bottom > 0 && at.left < innerWidth && at.top < innerHeight) {
        seen.set(el, stands(el, at, now, controls.get(el) ?? heir(gone, el, at, box) ?? { box, stood: [], last: null }));
      }
    }
  }
  controls = seen;
  const over = performance.now();
  next = over + RESTS * (over - now);
}

// one drawn anew just as it was, such as by a page that draws all of itself at
// each change, is the same to the user
function heir(gone: Map<string, Control>, el: Element, at: DOMRect, box: Element): Control | undefined {
  const was = gone.size === 0 ? undefined : gone.get(drawn_as(el, at));
  return was?.box === box ? was : undefined;
}

function drawn_as(el: Element, at: DOMRect): string {
  return JSON.stringify([el.tagName, words_of(el), ...[at.left, at.top, at.right, at.bottom].map(Math.round)]);
}

function words_of(el: Element): string {
  return (el.getAttribute("aria-label") ?? "") + " " + el.textContent;
}

function stands(el: Element, at: DOMRect, now: number, c: Control): Control {
  const over = document.elementFromPoint((Math.max(at.left, 0) + Math.min(at.right, innerWidth)) / 2, (Math.max(at.top, 0) + Math.min(at.bottom, innerHeight)) / 2);
  const covered = over !== null && !el.contains(over) && !over.contains(el);
  const last = c.stood.at(-1);
  if (last === undefined || last.covered !== covered || last.at.left !== at.left || last.at.top !== at.top || last.at.right !== at.right || last.at.bottom !== at.bottom) {
    c.stood.push({ at, covered, from: now });
  }
  while (c.stood.length > 1 && c.stood[1].from <= now - DOUBLE_CLICK) {
    c.stood.shift();
  }
  return c;
}

// whether what ev pressed was there, under the finger and uncovered, for longer
// than a double press takes: else it was meant for what was there before
function steady(ev: MouseEvent, { stood, last }: Control, words: string): boolean {
  const now = stood[stood.length - 1];
  const by_key = ev.detail === 0;
  return uncovered(ev) && ev.timeStamp - stood[0].from >= DOUBLE_CLICK && !(lately(last, ev.timeStamp) && last.words !== words)
    && stood.every(({ at, covered }) => (!covered || now.covered) && (by_key || same(at, now.at) || (ev.clientX >= at.left && ev.clientX <= at.right && ev.clientY >= at.top && ev.clientY <= at.bottom)));
}

function lately(last: Control["last"], at: number): last is NonNullable<Control["last"]> {
  return last !== null && at - last.at < DOUBLE_CLICK;
}

let press: Press | null = null;
let pressing: { on: AddonId | null; label: HTMLLabelElement | null } | null = null;

// The browser marks the events of its user, and this hears each before any
// piece's code, being here before it.
window.addEventListener("click", (ev) => {
  if (!ev.isTrusted) {
    return;
  }
  const el = ev.target instanceof Element ? ev.target.closest(CONTROL) : null;
  const box = el === null ? null : box_around(el);
  const on = box === null ? null : BOXES.get(box) ?? null;
  // a press on a label clicks what it is for too, maybe another addon's
  if (pressing?.label?.control === ev.target) {
    press = pressing.on === on ? press : null;
  } else {
    press = el === null || box === null ? null : pressed(ev, el, box, on);
    pressing = { on, label: ev.target instanceof Element ? ev.target.closest("label") : null };
  }
  setTimeout(() => {
    [press, pressing] = [null, null];
  });
}, true);

function box_around(el: Element): Element | null {
  let at: Element | null = el;
  while (at !== null && !BOXES.has(at)) {
    at = at.parentElement;
  }
  return at;
}

function pressed(ev: MouseEvent, el: Element, box: Element, on: AddonId | null): Press {
  look();
  const control = controls.get(el) ?? stands(el, el.getBoundingClientRect(), performance.now(), { box, stood: [], last: null });
  const words = words_of(el);
  const its = { on, at: ev.timeStamp, steady: steady(ev, control, words), control };
  if (!lately(control.last, ev.timeStamp)) {
    control.last = { words, what: null, at: ev.timeStamp };
  }
  return its;
}

export function press_taken(addon: AddonId): Press | null {
  const own = press?.on === addon ? press : null;
  press = own === null ? press : null;
  return own;
}

// null: the press was meant for something else, so what mustn't run. Else what
// to call once it is answered: until a moment after, the same control pressed
// for something else is a double press, what it stands for changed under it
export function press_runs({ at, steady: stood, control }: Press, what: string): (() => void) | null {
  const { last } = control;
  if (!stood || last === null || (last.what !== null && last.what !== what && lately(last, at))) {
    return null;
  }
  const its = { ...last, what, at: Infinity };
  control.last = its;
  return () => {
    its.at = performance.now();
  };
}
