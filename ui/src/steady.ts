import { type RefObject, useLayoutEffect, useRef } from "react";

// while held it never gets lower than it was
export function useSteady(held: boolean): RefObject<HTMLDivElement | null> {
  const box = useRef<HTMLDivElement>(null);
  const tall = useRef(0);
  useLayoutEffect(() => {
    if (box.current !== null) {
      box.current.style.minHeight = held ? tall.current + "px" : "";
      tall.current = box.current.getBoundingClientRect().height;
    }
  });
  return box;
}
