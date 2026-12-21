import { useCallback, useEffect, useState } from "react";

// what is shown stays drawn, leaving, after it closes, until it says it
// is gone
export function useLeaving(on: boolean): ["on" | "leaving" | false, () => void] {
  const [kept, setKept] = useState(on);
  if (on && !kept) {
    setKept(true);
  }
  const gone = useCallback(() => setKept(false), []);
  return [on ? "on" : kept ? "leaving" : false, gone];
}

// once el, leaving, has finished its animations, gone
export function useGone(el: React.RefObject<HTMLElement | null>, leaving: boolean, gone: () => void): void {
  useEffect(() => {
    if (!leaving) {
      return undefined;
    }
    let on = true;
    void Promise.allSettled((el.current?.getAnimations() ?? []).map((move) => move.finished)).then(() => on && gone());
    return () => {
      on = false;
    };
  }, [el, leaving, gone]);
}
