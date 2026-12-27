import { autoUpdate } from "@floating-ui/dom";
import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { useMonland } from "./monland.ts";

const DOUBLE_CLICK = 600;

// whether place has been this one for longer than a double click takes,
// whose second half is meant for what was there before
export function useSettled(place: unknown): boolean {
  const [seen, setSeen] = useState({ place, settled: false });
  if (seen.place !== place) {
    setSeen({ place, settled: false });
  }
  useEffect(() => {
    const timer = setTimeout(() => setSeen({ place, settled: true }), DOUBLE_CLICK);
    return () => clearTimeout(timer);
  }, [place]);
  return seen.place === place && seen.settled;
}

let uncovered_at = -Infinity;

// in the tree of what lies over the app for as long as that is there, its way out too
export function Covers(): null {
  useLayoutEffect(() => {
    useMonland.setState((s) => ({ covers: s.covers + 1 }));
    return () => {
      uncovered_at = performance.now();
      useMonland.setState((s) => ({ covers: s.covers - 1 }));
    };
  }, []);
  return null;
}

// the same, and nothing lies over the page or has just gone from it: the
// intro, what Covers stands in, a message that changed, what a press outside own closes
export function useSettledUncovered(place: string, own = ".page"): boolean {
  const told = useMonland((s) => s.banner?.text);
  const faded = useMonland((s) => s.faded);
  const covered = useMonland((s) => s.intro || s.covers > 0);
  const [presses, setPresses] = useState(0);
  useEffect(() => {
    const press = (ev: MouseEvent) => ev.target instanceof Element && ev.target.closest(own) === null && setPresses((n) => n + 1);
    window.addEventListener("click", press, true);
    return () => window.removeEventListener("click", press, true);
  }, [own]);
  return useSettled(JSON.stringify([place, told, faded, covered, presses])) && !covered;
}

type Stand = Pick<DOMRect, "left" | "right" | "top">;

function look(el: HTMLElement): Stand {
  const { left, right, top } = el.getBoundingClientRect();
  return { left, right, top };
}

const same = (a: Stand | null, b: Stand) => a !== null && Math.max(Math.abs(a.left - b.left), Math.abs(a.right - b.right), Math.abs(a.top - b.top)) < 4;

// awake: whether a card's buttons have stood still on the screen, whatever
// moves them, and nothing lay over them. still: the same as a press comes,
// which can be before the page shows a move
export function useStill(at: RefObject<HTMLElement | null>): { awake: boolean; still: () => boolean } {
  const [stand, setStand] = useState<Stand | null>(null);
  useEffect(() => {
    const el = at.current;
    return el === null ? undefined : autoUpdate(el, null, () => {
      const now = look(el);
      setStand((was) => (same(was, now) ? was : now));
    });
  }, [at]);
  const still = () => {
    const now = at.current === null ? null : look(at.current);
    if (now === null || same(stand, now)) {
      return now !== null;
    }
    setStand(now);
    return false;
  };
  return { awake: useSettledUncovered(JSON.stringify(stand), "[data-slot=card]"), still };
}

// as far apart as Android has the two taps of a double tap at most
const DOUBLE_PLACE = 100;

type Pressing = Pick<MouseEvent, "type" | "target" | "timeStamp" | "detail" | "clientX" | "clientY">;

// how many presses are remembered while what they went to is there: any of it
// can go long after, as a slow answer comes
const KEPT = 16;

// on: the data-press it went to, null for anything else on the page. at: when,
// or when that went away, as only then something else can stand there. place:
// null for a key's
type Press = { on: string | null; at: number; gone: boolean; place: { x: number; y: number } | null; el: Element; pointer: number; down: boolean };
let presses: Press[] = [];

function pressed_on(el: EventTarget | null): string | null {
  return el instanceof Element ? el.closest("[data-press]")?.getAttribute("data-press") ?? null : null;
}

function place_of({ type, detail, clientX, clientY }: Pressing): Press["place"] {
  return type === "click" && detail === 0 ? null : { x: clientX, y: clientY };
}

const goes = new MutationObserver(() => {
  for (const p of presses.filter(({ el, on, gone }) => !gone && (!el.isConnected || pressed_on(el) !== on))) {
    [p.gone, p.at] = [true, performance.now()];
  }
  presses.every((p) => p.gone) && goes.disconnect();
});

for (const kind of ["pointerdown", "click"] as const) {
  window.addEventListener(kind, (ev) => {
    // a switch clicks its own hidden input after a press on it, which is no press
    if (ev.isTrusted && ev.target instanceof Element) {
      const el = ev.target.closest("button") ?? ev.target;
      // since its own pointerdown the button can have got another name
      const own = kind === "click" ? presses.findLast((p) => p.down && p.pointer === ev.pointerId && p.el === el) : undefined;
      presses = [...presses.filter((p) => p !== own && (!p.gone || ev.timeStamp - p.at < DOUBLE_CLICK)).slice(1 - KEPT), { on: pressed_on(el), at: ev.timeStamp, gone: false, place: place_of(ev), el, pointer: ev.pointerId, down: kind === "pointerdown" }];
      goes.observe(document, { subtree: true, childList: true, attributeFilter: ["data-press"] });
    }
  }, true);
}
// a finger that scrolls the page presses nothing
window.addEventListener("pointercancel", (ev) => {
  const last = presses.findLastIndex((p) => p.pointer === ev.pointerId);
  presses = presses.filter((_, k) => k !== last);
}, true);

// false: the second half of a double press whose first went to something else,
// or a press meant for what has just gone from over the app
export function counts(ev: Pressing): boolean {
  const [on, place] = [pressed_on(ev.target), place_of(ev)];
  return ev.timeStamp - uncovered_at >= DOUBLE_CLICK && presses.every((p) => p.on === on || ev.timeStamp - p.at >= DOUBLE_CLICK || (p.place !== null && place !== null && Math.hypot(p.place.x - place.x, p.place.y - place.y) > DOUBLE_PLACE));
}
