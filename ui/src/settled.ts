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

// in the tree of what lies over the app for as long as that is there, its way out too
export function Covers(): null {
  useLayoutEffect(() => {
    useMonland.setState((s) => ({ covers: s.covers + 1 }));
    return () => useMonland.setState((s) => ({ covers: s.covers - 1 }));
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
