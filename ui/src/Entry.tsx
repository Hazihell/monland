import { ArrowSquareOutIcon, CaretDownIcon, CaretRightIcon, CheckIcon, HandPalmIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import * as Md from "../../lib/md.ts";
import { asked_of, takes_answer, type Asking } from "../../lib/answers.ts";
import type { Waiting } from "../../protocol/app.ts";
import { AddonIcon, To } from "./AddonLink.tsx";
import { Answers, Status } from "./Answers.tsx";
import { api, failure, posting } from "./api.ts";
import { Age, From } from "./Asked.tsx";
import { Alert, AlertDescription, Button, buttonVariants, Card, CardContent, Collapsible, CollapsibleContent, CollapsibleTrigger, Spinner } from "./kit/kit.ts";
import { Blocks, PROSE } from "./Markdown.tsx";
import { mark_drop, sent_name, useMarks } from "./marks.ts";
import { note, useMonland } from "./monland.ts";
import { useStill } from "./settled.ts";
import { STRUCK, Tick, ToChat, Words } from "./Waiting.tsx";

type Put = Extract<Waiting, { $: "put" }>;

function Stand({ w: { needs, about, open, to, addon }, handled }: { w: Put; handled: boolean }): ReactNode {
  const icon = useMonland((s) => s.pieces.find((x) => x.addon === addon)?.icon);
  const opens = open !== undefined && to !== undefined && !handled;
  if (needs === undefined && about === undefined && !opens) {
    return null;
  }
  const asks = needs !== undefined && !handled;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
      {needs === undefined && about === undefined ? null : <span className={cn("flex items-center gap-1.5 tabular-nums", asks ? "font-semibold text-act-ink" : "text-muted-foreground")}>
        {asks && icon === undefined ? <HandPalmIcon weight="fill" className="size-4 shrink-0" /> : <AddonIcon icon={icon} bold={asks} className="size-4.5 shrink-0" />}{needs ?? about}
      </span>}
      {opens ? <To to={to} className={buttonVariants({ size: "lg" })}>{open}<CaretRightIcon weight="bold" /></To> : null}
    </div>
  );
}

// Done, at once: pressed: it was, here
function useDone(mon: string, w: Asking, handled: boolean) {
  const buttons = useRef<HTMLDivElement>(null);
  const { awake, still } = useStill(buttons);
  const [busy, setBusy] = useState(false);
  const [pressed, setPressed] = useState(false);
  if (handled && busy) {
    setBusy(false);
  }
  const done = async (): Promise<boolean> => {
    const got = w.$ === "own" ? await api("/api/mons/:id/waits", { id: mon, init: posting({ done: w.key }) })
      : await api("/api/addons/:id/call", { id: w.addon, init: posting({ mon, name: w.done, input: { key: w.key }, pressed: true, stamp: w.stamp }) });
    if (!got.ok) {
      note(failure(got));
      return false;
    }
    const went = !("waits" in got.data && got.data.waits === true);
    setPressed(went);
    went && mark_drop(mon, w);
    return went;
  };
  const tick = (ev: MouseEvent) => {
    if (ev.nativeEvent.isTrusted && still()) {
      setBusy(true);
      void done().then(setBusy);
    }
  };
  return { buttons, asleep: busy || !awake, tick, pressed };
}

function Look({ name, url }: { name: string; url: string }): ReactNode {
  const how = buttonVariants({ variant: "ghost", className: "-ms-2 h-auto min-h-11 gap-1 ps-2 pe-0 text-left whitespace-normal text-act-ink wrap-anywhere hover:text-act-ink" });
  return url.startsWith("/") ? <To to={url} className={how}>{name}<CaretRightIcon weight="bold" /></To> : <a href={url} target="_blank" rel="noreferrer" className={how}>{name}<ArrowSquareOutIcon /></a>;
}

export function Check({ mon, w: now, handled }: { mon: string; w: Put; handled: boolean }): ReactNode {
  const id = useId();
  // its addon may take it off the list before the page hears it was sent
  const told = useMarks((s) => s.sent[sent_name(mon, { ...asked_of(now), stamp: now.stamp })]);
  const w = now.sent === undefined && told !== undefined ? { ...now, sent: told } : now;
  const { buttons, asleep, tick, pressed } = useDone(mon, w, handled);
  const over = handled && w.sent === undefined;
  const done = !handled ? <Button variant="outline" className="h-11 px-3 data-disabled:opacity-50" disabled={asleep} focusableWhenDisabled onClick={tick}>Done</Button>
    : pressed ? <span className="flex h-11 items-center gap-1 pe-1 font-medium text-success"><CheckIcon weight="bold" />Done</span>
    : over ? <span className="flex h-11 items-center pe-1 text-muted-foreground">No longer to check</span> : null;
  return (
    <Card size="sm" role="article" aria-labelledby={id} className="gap-3">
      <CardContent>
        <div className="relative">
          <p id={id} className={cn("text-lg/6 font-semibold text-pretty wrap-break-word", over && STRUCK)}><Words text={w.text} /></p>
          {w.to === undefined ? null : <To to={w.to} aria-labelledby={id} className="absolute inset-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/30" />}
        </div>
        {w.note === undefined ? null : <div className={cn(PROSE, "mt-1.5 text-pretty wrap-break-word")}><Blocks x={Md.md_parse(w.note)} /></div>}
        {w.by === null ? null : <div className="mt-1.5"><From parts={[w.by, <Age since={w.since} />]} /></div>}
        <div className="mt-1.5 flex items-center gap-2 text-sm empty:hidden"><Status mon={mon} w={w} off={handled && w.sent === undefined} idle={null} /></div>
      </CardContent>
      <CardContent ref={buttons}><Answers mon={mon} w={w} off={handled} look={w.look === undefined ? null : <Look {...w.look} />} done={done} /></CardContent>
    </Card>
  );
}

export function Entry({ mon, w, handled }: { mon: string; w: Asking; handled: boolean }): ReactNode {
  const id = useId();
  const { buttons, asleep, tick } = useDone(mon, w, handled);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null | undefined>(undefined);
  const { to } = w;
  const asks: boolean = takes_answer(w);
  const by = w.$ === "put" ? w.by : null;
  const ticks = w.$ === "own" || w.done !== undefined;
  const said = to === undefined ? null : { to, text: w.text, ...(w.$ === "put" ? { name: w.name } : {}) };
  const flip = () => {
    setOpen(!open);
    if (!open && typeof text !== "string") {
      setText(undefined);
      void (w.$ === "own" ? api("/api/mons/:id/waits", { id: mon, query: { key: w.key } }) : api("/api/addons/:id/note", { id: w.addon, query: { mon, key: w.key } })).then((got) => setText(got.ok ? got.data.note ?? null : null));
    }
  };
  const noted = w.noted && (!handled || typeof text === "string");
  return (
    <Card size="sm" role="article" aria-labelledby={id} className="gap-3">
      <Collapsible open={open} onOpenChange={flip}>
        <CardContent onClick={(ev) => noted && !(ev.target instanceof Element && ev.target.closest("a, button") !== null) && flip()}>
          <div className="relative">
            <p id={id} className={cn("text-pretty wrap-break-word [&_a]:relative [&_a]:z-1", handled && STRUCK)}><Words text={w.text} /></p>
            {to === undefined ? null : <To to={to} aria-labelledby={id} className="absolute inset-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/30" />}
          </div>
          {w.$ === "put" ? <Stand w={w} handled={handled} /> : null}
          {by === null ? null : <div className="mt-1.5"><From parts={[by, <Age since={w.since} />]} /></div>}
          <div ref={buttons} className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
            {asks ? <Status mon={mon} w={w} off={handled} /> : <span className="flex-1">{by === null ? <Age since={w.since} /> : null}</span>}
            {noted ? <CollapsibleTrigger render={<Button variant="ghost" size="sm" className={cn("text-act-ink", by !== null && "-ms-2.5")} />}>Note<CaretDownIcon weight="bold" className="size-3.5 transition-transform group-aria-expanded/button:rotate-180" /></CollapsibleTrigger> : null}
            {said === null ? null : <ToChat mon={mon} w={said} say={w.$ === "own" ? w.say : undefined} variant="outline" off={handled} />}
            {ticks ? <Tick handled={handled} asleep={asleep} press={tick} /> : null}
          </div>
        </CardContent>
        <CollapsibleContent className={cn(PROSE, "px-(--card-spacing) pt-2 text-sm wrap-break-word text-muted-foreground")}>
          {text === undefined ? <Spinner /> : text === null ? <Alert variant="destructive"><AlertDescription>Could not read the note.</AlertDescription></Alert> : <Blocks x={Md.md_parse(text)} />}
        </CollapsibleContent>
      </Collapsible>
      {asks ? <CardContent><Answers mon={mon} w={w} off={handled} /></CardContent> : null}
    </Card>
  );
}
