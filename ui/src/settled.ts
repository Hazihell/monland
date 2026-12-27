import { useEffect, useLayoutEffect, useState } from "react";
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
// intro, what Covers stands in, a message that changed, what a press beside it closes
export function useSettledUncovered(place: string): boolean {
  const told = useMonland((s) => s.banner?.text);
  const faded = useMonland((s) => s.faded);
  const covered = useMonland((s) => s.intro || s.covers > 0);
  const [presses, setPresses] = useState(0);
  useEffect(() => {
    const press = (ev: MouseEvent) => ev.target instanceof Element && ev.target.closest(".page") === null && setPresses((n) => n + 1);
    window.addEventListener("click", press, true);
    return () => window.removeEventListener("click", press, true);
  }, []);
  return useSettled(JSON.stringify([place, told, faded, covered, presses])) && !covered;
}
