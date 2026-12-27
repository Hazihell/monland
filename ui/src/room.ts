import { useEffect, useState } from "react";

const KEYBOARD = 100;
const LOW_MS = 350;

type View = { width: number; height: number; typing: boolean };

type Room = { width: number; height: number; highest: number; keyboard: boolean };

// a browser doesn't say that the keyboard is open, only that the view got lower
export function room_next(was: Room | null, { width, height, typing }: View): Room {
  if (was === null || was.width !== width) {
    // what the browser takes for itself is as high whichever way the phone is held
    const without_keyboard = was === null ? height : was.width + was.highest - width;
    const keyboard = was?.keyboard === true && typing && without_keyboard - height > KEYBOARD;
    return { width, height, highest: keyboard ? without_keyboard : height, keyboard };
  }
  const highest = Math.max(was.highest, height);
  return { width, height, highest, keyboard: highest - height > (typing ? 0 : KEYBOARD) };
}

function view_now(): View & { top: number } {
  const { width, height, scale, offsetTop } = visualViewport ?? { width: innerWidth, height: innerHeight, scale: 1, offsetTop: 0 };
  return { width: Math.round(width * scale), height: Math.round(height * scale), typing: document.activeElement instanceof HTMLInputElement, top: scale === 1 ? Math.round(offsetTop) : 0 };
}

// as the user goes from field to field a phone may show a lower keyboard only for a moment
function useStays({ height, keyboard }: Room): number {
  const [stays, setStays] = useState(height);
  if (stays !== height && (!keyboard || height < stays)) {
    setStays(height);
  }
  useEffect(() => {
    const timer = setTimeout(() => setStays(height), LOW_MS);
    return () => clearTimeout(timer);
  }, [height]);
  return stays;
}

export function useRoom(): { top: number; height: number; keyboard: boolean } {
  const [{ room, top }, setRoom] = useState(() => {
    const { top, ...view } = view_now();
    return { room: room_next(null, view), top };
  });
  useEffect(() => {
    const look = () => {
      const { top, ...view } = view_now();
      setRoom((was) => ({ room: room_next(was.room, view), top }));
    };
    const on = [[visualViewport, "resize"], [visualViewport, "scroll"], [document, "focusin"], [document, "focusout"]] as const;
    on.forEach(([at, what]) => at?.addEventListener(what, look));
    return () => on.forEach(([at, what]) => at?.removeEventListener(what, look));
  }, []);
  return { top, height: useStays(room), keyboard: room.keyboard };
}

export function shift_for(field: { top: number; bottom: number } | null, picture: number, room: number, from = 0): number {
  const up = field === null ? from : Math.min(field.top, Math.max(from, field.bottom - room));
  return Math.max(0, Math.min(up, picture - room));
}
