import { autoUpdate } from "@floating-ui/dom";
import { useEffect, useState } from "react";
import { useMonland } from "./monland.ts";

const DOUBLE_CLICK = 600;
const LOOK = 100;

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

// the same, and nothing lies over the page or has just gone from it: the
// intro, the todo editor, a message that changed, what a press outside own closes
export function useSettledUncovered(place: string, own = ".page"): boolean {
  const told = useMonland((s) => s.banner?.text);
  const faded = useMonland((s) => s.faded);
  const covered = useMonland((s) => s.intro || s.editing);
  const [presses, setPresses] = useState(0);
  useEffect(() => {
    const press = (ev: MouseEvent) => ev.target instanceof Element && ev.target.closest(own) === null && setPresses((n) => n + 1);
    window.addEventListener("click", press, true);
    return () => window.removeEventListener("click", press, true);
  }, [own]);
  return useSettled(JSON.stringify([place, told, faded, covered, presses])) && !covered;
}

// a shorter word on one button moves the next one in its row
function look(el: HTMLElement): number[] {
  return [el, ...el.querySelectorAll("button")].flatMap((x) => {
    const { left, right, top } = x.getBoundingClientRect();
    return [left, right, top];
  });
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, k) => Math.abs(x - b[k]) < 4);

// tells as it falls asleep and wakes, not as it moves: a place in a state
// would draw its card again at each frame of a scroll
function resting(tell: (rests: boolean) => void): { still: (el: HTMLElement) => boolean; stop: () => void } {
  let stand: number[] = [];
  let rests = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const turn = (to: boolean) => {
    rests = to;
    tell(to);
  };
  const stop = () => {
    clearTimeout(timer);
    stand = [];
  };
  const still = (el: HTMLElement) => {
    const now = look(el);
    if (!same(stand, now)) {
      stop();
      stand = now;
      turn(false);
      timer = setTimeout(() => turn(true), DOUBLE_CLICK);
    }
    return rests;
  };
  return { still, stop };
}

// awake: whether what a card has here has stood still on the screen, whatever
// moves it, and nothing lay over it. still: the same as a press comes, which
// can be before the page shows a move
export function useStill(el: HTMLElement | null): { awake: boolean; still: () => boolean } {
  const [rests, setRests] = useState(false);
  const [rest] = useState(() => resting(setRests));
  const uncovered = useSettledUncovered("", el?.closest("[role=dialog]") ? "[role=dialog]" : "[data-slot=card]");
  useEffect(() => rest.stop, [el, rest]);
  // asleep it only looks now and then: at each frame of a scroll that costs more than the scroll
  useEffect(() => {
    if (el === null) {
      return undefined;
    }
    if (rests) {
      return autoUpdate(el, null, () => rest.still(el));
    }
    const looks = setInterval(() => rest.still(el), LOOK);
    return () => clearInterval(looks);
  }, [el, rest, rests]);
  useEffect(() => {
    el !== null && rest.still(el);
  });
  return { awake: rests && uncovered, still: () => el !== null && rest.still(el) };
}
