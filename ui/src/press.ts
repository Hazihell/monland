import type { AddonId } from "../../protocol/addon.ts";
import { useMonland } from "./monland.ts";
import { DOUBLE_CLICK, same, uncovered } from "./settled.ts";

const CONTROL = "button, a, input, select, textarea, label, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=option], [role^=menuitem]";

type Stood = { at: DOMRect; covered: boolean; from: number };

type Control = { box: Element; stood: Stood[]; pressed: { words: string; call: string | null; answered_at: number } | null };

type Press = { on: AddonId | null; at: number; words: string; early: boolean; control: Control };

const BOXES = new Map<Element, AddonId>();
let controls = new Map<Element, Control>();
let due = false;
const REST_PER_LOOK = 10;
let next = 0;

const changes = new MutationObserver(look_soon);

export function own(el: Element, addon: AddonId): () => void {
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
        seen.set(el, stands(el, at, now, controls.get(el) ?? as_before_redraw(gone, el, at, box) ?? { box, stood: [], pressed: null }));
      }
    }
  }
  controls = seen;
  const over = performance.now();
  next = over + REST_PER_LOOK * (over - now);
}

function as_before_redraw(gone: Map<string, Control>, el: Element, at: DOMRect, box: Element): Control | undefined {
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

function stood_there(ev: MouseEvent, { stood }: Control): boolean {
  const now = stood[stood.length - 1];
  const by_key = ev.detail === 0;
  const under_finger = (at: DOMRect) => by_key || same(at, now.at) || (ev.clientX >= at.left && ev.clientX <= at.right && ev.clientY >= at.top && ev.clientY <= at.bottom);
  return ev.timeStamp - stood[0].from >= DOUBLE_CLICK && stood.every(({ at, covered }) => under_finger(at) && (!covered || now.covered));
}

function just_pressed({ pressed }: Control, at: number): Control["pressed"] {
  return pressed !== null && at - pressed.answered_at < DOUBLE_CLICK ? pressed : null;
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
  const control = controls.get(el) ?? stands(el, el.getBoundingClientRect(), performance.now(), { box, stood: [], pressed: null });
  const words = words_of(el);
  const before = just_pressed(control, ev.timeStamp);
  const early = !uncovered(ev) || !stood_there(ev, control) || (before !== null && before.words !== words);
  control.pressed = before ?? { words, call: null, answered_at: ev.timeStamp };
  return { on, at: ev.timeStamp, words, early, control };
}

export function press_taken(addon: AddonId): Press | null {
  const own = press?.on === addon ? press : null;
  press = own === null ? press : null;
  return own;
}

export function answered_unless_early({ at, words, early, control }: Press, call: string): (() => void) | null {
  const before = just_pressed(control, at);
  if (early || (before !== null && before.call !== null && before.call !== call)) {
    return null;
  }
  const pressed = { words, call, answered_at: Infinity };
  control.pressed = pressed;
  return () => {
    pressed.answered_at = performance.now();
  };
}
