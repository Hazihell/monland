import { useEffect, useState } from "react";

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
