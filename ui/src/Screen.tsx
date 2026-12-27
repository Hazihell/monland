import { CornersInIcon, CornersOutIcon, XIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useRef, useState, type ReactNode } from "react";
import { useEdgeBack } from "./Back.tsx";
import { Button, Drawer, DrawerClose, DrawerContent, DrawerSwipeHandle, DrawerTitle } from "./kit/kit.ts";
import type { Fill } from "./Live.tsx";
import { useRoom } from "./room.ts";
import { Covers, useSettled } from "./settled.ts";

// over: which blocks and buttons stand between the bar and the page, which moves
// as they come and go, not what they say: a countdown there changes all the time;
// and whether they are being answered: the page may ask the same again
export function Screen({ place, what, over, busy, full, fill, done, hide, children }: { place: string; what: ReactNode; over: string; busy: boolean; full: boolean; fill: ((full: boolean) => void) | null; done: () => void; hide: () => void; children: (fill: Fill) => ReactNode }): ReactNode {
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);
  const [whole, setWhole] = useState<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(true);
  const close = useRef<HTMLButtonElement>(null);
  const { top, height, keyboard } = useRoom();
  const settled = useSettled(full);
  const [part, setPart] = useState("");
  const stands = useSettled(JSON.stringify([over, part]));
  const bar_stands = useSettled(JSON.stringify([over, part, height])) || full;
  useEdgeBack(popup, hide);
  return (
    <Drawer open={open} onOpenChange={(_, { reason }) => reason !== "outside-press" && (full ? hide() : setOpen(false))} onOpenChangeComplete={(on) => on || hide()}>
      <DrawerContent
        ref={setPopup}
        initialFocus={close}
        // what takes no touch yet leaves it to the sheet under it, which a swipe would pull down
        data-base-ui-swipe-ignore={full || !settled || !bar_stands ? "" : undefined}
        className={cn("[--bar:calc(env(safe-area-inset-top)+3.0625rem)] [--drawer-inset:0px] transition-transform data-[swipe-axis=y]:[--drawer-content-max-height:none] data-[swipe-axis=y]:[--drawer-content-width:100%]", full ? "inset-0 h-full rounded-none border-0 bg-background" : "rounded-t-4xl rounded-b-none border-x-0 border-b-0 border-border starting:transform-(--closed-transform)")}
        style={full ? undefined : { bottom: "calc(100% - " + (top + height) + "px)" }}
      >
        <div
          className={cn("flex min-h-0 flex-col", full && "absolute inset-x-0", !keyboard && "pb-[env(safe-area-inset-bottom)]", (!settled || !open) && "pointer-events-none")}
          style={full ? { top, height } : { maxHeight: "calc(" + height + "px - env(safe-area-inset-top) - " + (keyboard ? 0.5 : 3) + "rem)" }}
        >
          {full ? null : <DrawerSwipeHandle className="after:bg-muted-foreground/50 group-data-[swipe-axis=y]/drawer-popup:after:w-10" />}
          <header className={cn("flex shrink-0 items-center gap-1 pr-1 pl-4", !bar_stands && "pointer-events-none", full && "h-(--bar) border-b pt-[env(safe-area-inset-top)]")}>
            <DrawerTitle className={cn("min-w-0 flex-1 truncate text-left font-sans leading-normal", full ? "text-sm" : "text-base font-semibold")} dir="rtl"><bdi dir="ltr">{place}</bdi></DrawerTitle>
            {fill === null ? null : (
              <Button variant="ghost" size="icon-lg" aria-label={full ? "Back to the sheet" : "Full screen"} onMouseDown={(ev) => ev.preventDefault()} onClick={() => fill(!full)}>
                {full ? <CornersInIcon className="size-5" weight="bold" /> : <CornersOutIcon className="size-5" weight="bold" />}
              </Button>
            )}
            <Button size="lg" disabled={busy} onClick={done}>Done</Button>
            <DrawerClose ref={close} render={<Button variant="ghost" size="icon-lg" aria-label="Close" />}><XIcon className="size-5" weight="bold" /></DrawerClose>
          </header>
          {full ? null : <div className="line-clamp-3 shrink-0 px-4 pt-1 pb-3 text-muted-foreground">{what}</div>}
          <div data-base-ui-swipe-ignore="" className={cn("flex min-h-0 flex-col", full ? "flex-1" : "pb-3", !stands && "pointer-events-none")}>{children({ whole, keyboard, sheet: !full, shows: setPart })}</div>
        </div>
        <Covers />
        <div ref={setWhole} className="pointer-events-none invisible absolute h-[calc(100dvh-var(--bar)-env(safe-area-inset-bottom))] w-screen" />
      </DrawerContent>
    </Drawer>
  );
}
