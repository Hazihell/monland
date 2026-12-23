import { useEffect, useRef } from "react";

declare class CloseWatcher extends EventTarget {
  onclose: (() => void) | null;
  destroy(): void;
}

const ANDROID = /Android/.test(navigator.userAgent);

// Android's Back closes the popup this is in, as Escape does: Base UI hears Back in its drawer only
export function BackCloses() {
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!ANDROID || !("CloseWatcher" in window)) {
      return undefined;
    }
    const watcher = new CloseWatcher();
    watcher.onclose = () => at.current?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    return () => watcher.destroy();
  }, []);
  return <span ref={at} hidden />;
}
