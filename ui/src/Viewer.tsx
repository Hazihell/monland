import { CaretLeftIcon, CaretRightIcon, DownloadSimpleIcon, XIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useRef, useState, type ComponentProps, type PointerEvent, type ReactNode, type WheelEvent } from "react";
import { create } from "zustand";
import { from_edge, useEdgeBack, useOverStep } from "./Back.tsx";
import { Hint } from "./Hint.tsx";
import { Attachment, AttachmentMedia, AttachmentTrigger, Badge, Button, buttonVariants, Dialog, DialogClose, DialogContent, DialogTitle } from "./kit/kit.ts";

type Pic = { src: string; name: string };

// the picture open, among the chat's pictures on screen; one closed stays drawn while it fades
const useViewer = create<{ pics: Pic[]; at: number; open: boolean }>(() => ({ pics: [], at: 0, open: false }));

const MOST = 8;
const TWICE = 300;
const SWIPE = 60;

// a picture of the chat opens over it, with the others on screen to step to
export function viewer_open(img: HTMLImageElement): void {
  const all = [...document.querySelectorAll<HTMLImageElement>("img[data-picture]")];
  const pics = (all.includes(img) ? all : [img]).map((el) => ({ src: el.currentSrc || el.src, name: el.alt.trim() || (el.src.split("/").pop() ?? "") }));
  useViewer.setState({ pics, at: Math.max(0, all.indexOf(img)), open: true });
}

function Framed({ children }: { children: ReactNode }): ReactNode {
  return (
    <Attachment orientation="vertical" className="w-fit overflow-hidden rounded-2xl border-0 bg-transparent has-data-[slot=attachment-media]:p-0">
      <AttachmentMedia variant="image" className="aspect-auto rounded-none bg-transparent group-data-[orientation=vertical]/attachment:w-fit *:max-w-full">{children}</AttachmentMedia>
    </Attachment>
  );
}

export function Picture({ src, name, title = "" }: { src: string; name: string; title?: string }): ReactNode {
  const img = useRef<HTMLImageElement>(null);
  return (
    <Framed>
      <Hint text={title}>
        <AttachmentTrigger className="static block cursor-zoom-in rounded-2xl -outline-offset-3 outline-ring/50 focus-visible:outline-3 focus-visible:outline-solid" aria-label={name} onClick={() => img.current !== null && viewer_open(img.current)}>
          <img ref={img} data-picture src={src} alt={name} loading="lazy" className="max-h-80 max-w-full" />
        </AttachmentTrigger>
      </Hint>
    </Framed>
  );
}

export function Video({ hint = "", ...props }: ComponentProps<"video"> & { hint?: string }): ReactNode {
  return <Framed><Hint text={hint}><video controls playsInline preload="metadata" {...props} /></Hint></Framed>;
}

type Spot = { z: number; x: number; y: number };

const REST: Spot = { z: 1, x: 0, y: 0 };

// one picture on the stage: pinched, wheeled or double tapped to zoom,
// dragged while zoomed, swiped to the next or down to close
function Stage({ pic, step, shut }: { pic: Pic; step: (by: number) => void; shut: () => void }): ReactNode {
  const stage = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState(REST);
  const [failed, setFailed] = useState(false);
  const [held, setHeld] = useState(false);
  const touch = useRef({ ids: new Map<number, { x: number; y: number }>(), gap: 0, from: REST, start: { x: 0, y: 0 }, last: 0, moved: false });

  const reach = (z: number): [number, number] => [(stage.current?.clientWidth ?? 0) / 2 * (z - 1), (stage.current?.clientHeight ?? 0) / 2 * (z - 1)];
  const kept = (z: number, x: number, y: number): Spot => {
    const [w, h] = reach(z);
    return z === 1 ? REST : { z, x: Math.min(w, Math.max(-w, x)), y: Math.min(h, Math.max(-h, y)) };
  };
  const zoom = (to: number, cx: number, cy: number, from: Spot) => {
    const z = Math.min(MOST, Math.max(1, to));
    const [w, h] = [(stage.current?.clientWidth ?? 0) / 2, (stage.current?.clientHeight ?? 0) / 2];
    const k = z / from.z;
    setSpot(kept(z, cx - w - (cx - w - from.x) * k, cy - h - (cy - h - from.y) * k));
  };

  const down = (ev: PointerEvent) => {
    if (from_edge(ev.clientX)) {
      return;
    }
    const t = touch.current;
    ev.currentTarget.setPointerCapture(ev.pointerId);
    t.ids.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    t.from = spot;
    t.moved = false;
    setHeld(true);
    const [a, b] = [...t.ids.values()];
    t.start = b === undefined ? { x: ev.clientX, y: ev.clientY } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    t.gap = b === undefined ? 0 : Math.hypot(a.x - b.x, a.y - b.y);
  };

  const move = (ev: PointerEvent) => {
    const t = touch.current;
    if (!t.ids.has(ev.pointerId)) {
      return;
    }
    t.ids.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    const [a, b] = [...t.ids.values()];
    if (b !== undefined && t.gap > 0) {
      t.moved = true;
      zoom(t.from.z * (Math.hypot(a.x - b.x, a.y - b.y) / t.gap), t.start.x, t.start.y, t.from);
      return;
    }
    const [dx, dy] = [a.x - t.start.x, a.y - t.start.y];
    t.moved ||= Math.hypot(dx, dy) > 6;
    if (t.from.z > 1 && t.moved) {
      setSpot(kept(t.from.z, t.from.x + dx, t.from.y + dy));
    }
  };

  const up = (ev: PointerEvent) => {
    const t = touch.current;
    const pinched = t.gap > 0;
    if (!t.ids.delete(ev.pointerId)) {
      return;
    }
    setHeld(t.ids.size > 0);
    if (t.ids.size > 0 || pinched) {
      t.gap = 0;
      t.from = spot;
      const [a] = [...t.ids.values()];
      t.start = a ?? t.start;
      t.moved = true;
      return;
    }
    const [dx, dy] = [ev.clientX - t.start.x, ev.clientY - t.start.y];
    if (t.from.z === 1 && Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy) * 1.5) {
      step(dx < 0 ? 1 : -1);
    } else if (t.from.z === 1 && dy > SWIPE * 1.5 && dy > Math.abs(dx) * 1.5) {
      shut();
    } else if (!t.moved && ev.timeStamp - t.last < TWICE) {
      zoom(spot.z > 1 ? 1 : 2.5, ev.clientX, ev.clientY, spot);
      t.last = 0;
    } else if (!t.moved) {
      t.last = ev.timeStamp;
    }
  };

  return (
    <div ref={stage} className="grid size-full touch-none place-items-center overflow-hidden select-none" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={(ev: WheelEvent) => zoom(spot.z * Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.002)), ev.clientX, ev.clientY, spot)}>
      {failed
        ? <p>Could not load this picture.</p>
        : <img src={pic.src} alt={pic.name} draggable={false} onError={() => setFailed(true)} className="max-h-full max-w-full object-contain transition-transform duration-220 ease-out will-change-transform" style={{ transform: `translate(${spot.x}px, ${spot.y}px) scale(${spot.z})`, transition: held ? "none" : undefined }} />}
      {spot.z === 1 ? null : <Badge variant="secondary" className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] bg-popover tabular-nums">{Math.round(spot.z * 100)}%</Badge>}
    </div>
  );
}

function shut(): void {
  useViewer.setState({ open: false });
}

export function Viewer(): ReactNode {
  const { pics, at, open } = useViewer();
  const pic = pics[at];
  const close = useRef<HTMLButtonElement>(null);
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);
  useOverStep(open, shut);
  useEdgeBack(popup, shut);
  const step = (by: number) => {
    if (at + by >= 0 && at + by < pics.length) {
      useViewer.setState({ at: at + by });
    }
  };
  const beside = "absolute top-1/2 -translate-y-1/2 active:not-aria-[haspopup]:-translate-y-1/2 pointer-coarse:hidden";
  return (
    <Dialog open={open} onOpenChange={shut}>
      {pic === undefined ? null : (
        <DialogContent ref={setPopup} showCloseButton={false} initialFocus={close} className="inset-0 block h-dvh max-w-none translate-none overscroll-contain rounded-none bg-background/98 p-0 ring-0 transition-transform sm:max-w-none" onKeyDown={(ev) => (ev.altKey || ev.metaKey ? undefined : ev.key === "ArrowLeft" ? step(-1) : ev.key === "ArrowRight" ? step(1) : undefined)}>
          <header className="absolute inset-x-0 top-0 z-1 flex items-center gap-2 pt-(--head-top) pr-3 pl-4.5">
            <DialogTitle className="min-w-0 flex-1 truncate font-sans text-sm leading-normal">{pic.name}</DialogTitle>
            <a className={buttonVariants({ variant: "ghost", size: "icon-lg" })} href={pic.src} download={pic.name} aria-label="Download"><DownloadSimpleIcon className="size-5" weight="bold" /></a>
            <DialogClose ref={close} render={<Button variant="ghost" size="icon-lg" aria-label="Close" />}><XIcon className="size-5" weight="bold" /></DialogClose>
          </header>
          <Stage key={pic.src} pic={pic} step={step} shut={shut} />
          {at > 0 ? <Button variant="outline" size="icon-lg" className={cn(beside, "left-3")} aria-label="Previous picture" onClick={() => step(-1)}><CaretLeftIcon className="size-5" weight="bold" /></Button> : null}
          {at < pics.length - 1 ? <Button variant="outline" size="icon-lg" className={cn(beside, "right-3")} aria-label="Next picture" onClick={() => step(1)}><CaretRightIcon className="size-5" weight="bold" /></Button> : null}
        </DialogContent>
      )}
    </Dialog>
  );
}
