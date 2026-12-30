import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Button as BaseButton } from "@base-ui/react/button";
import { Dialog } from "@base-ui/react/dialog";
import { Drawer } from "@base-ui/react/drawer";
import { Tooltip } from "@base-ui/react/tooltip";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type FocusEvent, type ReactElement, type ReactNode, type RefObject } from "react";

export const button = cva(
  "group/button inline-flex touch-target shrink-0 items-center justify-center rounded-4xl border border-transparent bg-clip-padding text-base font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/80",
        outline: "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary: "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]",
        ghost: "hover:bg-muted hover:text-foreground dark:hover:bg-muted/50",
        destructive: "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
      },
      size: { default: "h-9 gap-1.5 px-3", lg: "h-10 gap-1.5 px-4", "icon-sm": "size-8", "icon-lg": "size-10" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export function Button({ className, variant, size, ...props }: BaseButton.Props & VariantProps<typeof button>): ReactNode {
  return <BaseButton data-slot="button" className={cn(button({ variant, size }), className)} {...props} />;
}

export function Badge({ children }: { children: ReactNode }): ReactNode {
  return <span className="inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-3xl border border-transparent bg-secondary px-2 py-0.5 text-xs font-medium whitespace-nowrap text-secondary-foreground tabular-nums">{children}</span>;
}

// an item's number, after its title
export function No({ id }: { id: number }): ReactNode {
  return <> <span className="text-xs font-normal tracking-normal whitespace-nowrap text-muted-foreground tabular-nums">#{id}</span></>;
}

export function Hint({ text, children }: { text: string; children: ReactElement }): ReactNode {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger delay={0} render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner side="top" sideOffset={4} className="isolate z-50">
          <Tooltip.Popup className="z-50 inline-flex w-fit max-w-xs origin-(--transform-origin) items-center gap-1.5 rounded-xl bg-foreground px-3 py-1.5 text-xs wrap-anywhere text-background data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            {text}
            <Tooltip.Arrow className="z-50 size-2.5 translate-y-[calc(-50%-2px)] rotate-45 rounded-[2px] bg-foreground data-[side=bottom]:top-1 data-[side=top]:-bottom-2.5" />
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function Blank({ children }: { children: ReactNode }): ReactNode {
  return <div className="flex w-full min-w-0 flex-none flex-col items-center justify-center gap-4 rounded-2xl p-6 text-center text-balance"><div className="max-w-72 text-base text-foreground in-[.panel]:text-sm">{children}</div></div>;
}

const FIELD = "w-full border border-border bg-input/50 text-base transition-[color,box-shadow,background-color] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";

export function Field({ id, label, children }: { id: string; label: string; children: ReactNode }): ReactNode {
  return <div role="group" className="flex w-full flex-col gap-3"><label htmlFor={id} className="flex w-fit items-center gap-2 text-base leading-snug font-medium select-none">{label}</label>{children}</div>;
}

export function Input({ className, ...props }: ComponentProps<"input">): ReactNode {
  return <input className={cn(FIELD, "h-11 min-w-0 rounded-3xl px-3 py-1", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">): ReactNode {
  return <textarea className={cn(FIELD, "flex field-sizing-content min-h-11 resize-none rounded-2xl px-3 py-2", className)} {...props} />;
}

export function Dots({ parts }: { parts: string[] }): ReactNode {
  return (
    <span className="-ms-[1em] flex flex-wrap items-baseline [clip-path:inset(0_0_0_1em)] *:min-w-0 *:first:ps-[1em]">
      {parts.map((part, k) => <span key={part}>{k === 0 ? null : <i className="inline-block w-[1em] text-center not-italic"> · </i>}{part}</span>)}
    </span>
  );
}

declare class CloseWatcher extends EventTarget {
  onclose: (() => void) | null;
  destroy(): void;
}

// Android's Back closes the popup this is in, as Escape does: Base UI hears
// Back in its drawer only
function BackCloses(): ReactNode {
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!navigator.userAgent.includes("Android") || !("CloseWatcher" in window)) {
      return undefined;
    }
    const watcher = new CloseWatcher();
    watcher.onclose = () => at.current?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    return () => watcher.destroy();
  }, []);
  return <span ref={at} hidden />;
}

const ROOMY = matchMedia("(min-width: 40rem)");
const WIDE = matchMedia("(min-width: 80rem)");

function useMedia(query: MediaQueryList): boolean {
  const on = useCallback((then: () => void) => {
    query.addEventListener("change", then);
    return () => query.removeEventListener("change", then);
  }, [query]);
  return useSyncExternalStore(on, () => query.matches);
}

export const useRoomy = (): boolean => useMedia(ROOMY);

export const useWide = (): boolean => useMedia(WIDE);

const VEIL = "fixed inset-0 isolate z-50 bg-black/30 duration-100 supports-backdrop-filter:backdrop-blur-sm data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0";
const BOX = "fixed top-1/2 left-1/2 z-50 grid w-full -translate-x-1/2 -translate-y-1/2 gap-6 rounded-4xl bg-popover p-6 text-base text-popover-foreground shadow-xl ring-1 ring-foreground/5 duration-100 outline-none dark:ring-foreground/10 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95";

type Typed = HTMLInputElement | HTMLTextAreaElement;

// the dialog and the drawer take each other's place as the window changes, each
// with fields of its own: the one typed in has the focus and its caret in the
// new one before another key can come
function Kept({ last }: { last: RefObject<Typed | null> }): ReactNode {
  useLayoutEffect(() => {
    const was = last.current;
    if (was !== null) {
      const now = document.getElementById(was.id) as Typed | null;
      now?.setSelectionRange(was.selectionStart, was.selectionEnd);
      now?.focus({ preventScroll: true });
    }
  }, [last]);
  return null;
}

// a dialog in the middle of a wide screen, a sheet from the bottom of a phone's
export function Sheet({ open, close, focus, className, children }: { open: boolean; close: () => void; focus?: () => HTMLElement | null; className?: string; children: ReactNode }): ReactNode {
  const roomy = useRoomy();
  const last = useRef<Typed>(null);
  useEffect(() => {
    if (!open) {
      last.current = null;
    }
  }, [open]);
  const shown = { open, onOpenChange: (on: boolean) => on || close() };
  const popup = {
    initialFocus: focus,
    // back to what opened it as it closes, unless the user is elsewhere by then;
    // never as the other takes its place: a key would press what is behind both
    finalFocus: () => ROOMY.matches === roomy && (document.activeElement === document.body || document.activeElement?.closest("[role=dialog]") != null),
    onFocus: ({ target }: FocusEvent) => {
      if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.selectionStart !== null) {
        last.current = target;
      }
    },
  };
  return roomy ? (
    <Dialog.Root {...shown}>
      <Dialog.Portal>
        <Dialog.Backdrop className={VEIL} />
        <Dialog.Popup {...popup} className={cn(BOX, "max-h-[calc(100dvh-3rem)] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-md", className)}>
          <BackCloses />
          <Kept last={last} />
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  ) : (
    <Drawer.Root {...shown}>
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-50 min-h-dvh bg-black/30 opacity-[calc(1-var(--drawer-swipe-progress))] transition-opacity duration-450 ease-[cubic-bezier(0.32,0.72,0,1)] select-none data-ending-style:pointer-events-none data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)] data-starting-style:opacity-0 data-swiping:duration-0 supports-backdrop-filter:backdrop-blur-sm supports-[-webkit-touch-callout:none]:absolute" />
        <Drawer.Viewport className="fixed inset-0 z-50 select-none">
          <Drawer.Popup {...popup} className="group/sheet fixed inset-x-0 bottom-0 z-50 mx-auto mb-2 flex h-(--drawer-height,auto) max-h-[calc(100dvh-6rem)] min-h-0 w-[min(34rem,calc(100%-1rem))] transform-[translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col rounded-4xl border border-popover bg-popover text-base text-popover-foreground shadow-xl transition-[transform,height] duration-450 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform outline-none select-none [interpolate-size:allow-keywords] data-ending-style:transform-[translate3d(0,calc(100%+0.625rem),0)] data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)] data-starting-style:transform-[translate3d(0,calc(100%+0.625rem),0)] data-swiping:duration-0 dark:border-border">
            <div aria-hidden className="relative z-10 flex h-3 w-full shrink-0 cursor-grab items-end justify-center after:block after:h-1.5 after:w-[100px] after:shrink-0 after:rounded-full after:bg-muted active:cursor-grabbing" />
            <Drawer.Content className="flex min-h-0 flex-1 flex-col overflow-hidden overscroll-contain rounded-[inherit] select-text group-data-swiping/sheet:select-none">
              <Kept last={last} />
              {children}
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

export function SheetTitle({ className, children }: { className: string; children: string }): ReactNode {
  const Title = useRoomy() ? Dialog.Title : Drawer.Title;
  return <Title className={cn("font-heading text-xl", className)}>{children}</Title>;
}

export function Sure({ title, about, verb, yes, children }: { title: string; about: string; verb: string; yes: () => void; children: ReactElement }): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <Hint text={verb}><AlertDialog.Trigger render={children} /></Hint>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={VEIL} />
        <AlertDialog.Popup className={cn(BOX, "max-w-xs sm:max-w-md")}>
          <BackCloses />
          <div className="grid place-items-center gap-1.5 text-center sm:place-items-start sm:text-left">
            <AlertDialog.Title className="font-heading text-xl font-medium wrap-anywhere">{title}</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-balance wrap-anywhere text-muted-foreground md:text-pretty">{about}</AlertDialog.Description>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <AlertDialog.Close render={<Button variant="outline" />}>Cancel</AlertDialog.Close>
            <Button variant="destructive" onClick={() => { setOpen(false); yes(); }}>{verb}</Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

const TICK_MS = 30e3;

export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

// whether place has been seen as this one for longer than a double tap takes,
// whose second half is meant for what was there before
export function useSettled(place: string): boolean {
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => setSeen(place), 600);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      setSeen(null);
    };
  }, [place]);
  return seen === place;
}
