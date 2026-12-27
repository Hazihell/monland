import { useEffect, useState } from "react";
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

// the same, and nothing that lay over the page has just changed or gone: a
// message, the intro, or what a press beside the page closes
export function useSettledUncovered(place: string): boolean {
  const told = useMonland((s) => s.banner?.text);
  const faded = useMonland((s) => s.faded);
  const intro = useMonland((s) => s.intro);
  const [presses, setPresses] = useState(0);
  useEffect(() => {
    const press = (ev: MouseEvent) => ev.target instanceof Element && ev.target.closest(".page") === null && setPresses((n) => n + 1);
    window.addEventListener("click", press, true);
    return () => window.removeEventListener("click", press, true);
  }, []);
  return useSettled(JSON.stringify([place, told, faded, intro, presses])) && !intro;
}
