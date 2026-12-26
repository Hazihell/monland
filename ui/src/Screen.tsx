import { XIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useRef, useState, type ReactNode } from "react";
import { useEdgeBack } from "./Back.tsx";
import { Button, Dialog, DialogClose, DialogContent, DialogTitle } from "./kit/kit.ts";
import type { Fill } from "./Live.tsx";
import { useRoom } from "./room.ts";
import { useSettled } from "./settled.ts";

// over: which blocks and buttons stand between the bar and the page, which moves
// as they come and go, not what they say: a countdown there changes all the time;
// and whether they are being answered: the page may ask the same again
export function Screen({ place, over, busy, done, hide, children }: { place: string; over: string; busy: boolean; done: () => void; hide: () => void; children: (fill: Fill) => ReactNode }): ReactNode {
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);
  const [whole, setWhole] = useState<HTMLDivElement | null>(null);
  const close = useRef<HTMLButtonElement>(null);
  const { top, height, keyboard } = useRoom();
  const settled = useSettled(true);
  const stands = useSettled(over);
  useEdgeBack(popup, hide);
  return (
    <Dialog open onOpenChange={hide}>
      <DialogContent ref={setPopup} showCloseButton={false} initialFocus={close} className="inset-0 block max-w-none translate-none rounded-none bg-background p-0 ring-0 sm:max-w-none">
        <div className={cn("absolute inset-x-0 flex flex-col", !keyboard && "pb-[env(safe-area-inset-bottom)]", !settled && "pointer-events-none")} style={{ top, height }}>
          <header className="flex shrink-0 items-center gap-1 border-b pt-[calc(env(safe-area-inset-top)+0.25rem)] pr-1 pb-1 pl-4">
            <DialogTitle className="min-w-0 flex-1 truncate text-left font-sans text-sm leading-normal" dir="rtl"><bdi dir="ltr">{place}</bdi></DialogTitle>
            <Button size="lg" disabled={busy} onClick={done}>Done</Button>
            <DialogClose ref={close} render={<Button variant="ghost" size="icon-lg" aria-label="Close" />}><XIcon className="size-5" weight="bold" /></DialogClose>
          </header>
          <div ref={setWhole} className={cn("flex min-h-0 flex-1 flex-col", !stands && "pointer-events-none")}>{children({ whole, keyboard })}</div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
