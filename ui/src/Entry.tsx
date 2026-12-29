import { CaretDownIcon, CaretRightIcon, HandPalmIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import * as Md from "../../lib/md.ts";
import { takes_answer, type Asking } from "../../lib/answers.ts";
import type { Waiting } from "../../protocol/app.ts";
import { AddonIcon, To } from "./AddonLink.tsx";
import { Answers, Status } from "./Answers.tsx";
import { api, failure, posting } from "./api.ts";
import { Age, From } from "./Asked.tsx";
import { Alert, AlertDescription, Button, buttonVariants, Card, CardContent, Collapsible, CollapsibleContent, CollapsibleTrigger, Spinner } from "./kit/kit.ts";
import { Blocks, PROSE } from "./Markdown.tsx";
import { mark_drop } from "./marks.ts";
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

export function Entry({ mon, w, handled }: { mon: string; w: Asking; handled: boolean }): ReactNode {
  const id = useId();
  const buttons = useRef<HTMLDivElement>(null);
  const { awake, still } = useStill(buttons);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null | undefined>(undefined);
  const { to } = w;
  const asks: boolean = takes_answer(w);
  const by = w.$ === "put" ? w.by : null;
  const ticks = w.$ === "own" || w.done !== undefined;
  const said = to === undefined ? null : { to, text: w.text, ...(w.$ === "put" ? { name: w.name } : {}) };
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
    went && mark_drop(mon, w);
    return went;
  };
  const tick = (ev: MouseEvent) => {
    if (ev.nativeEvent.isTrusted && still()) {
      setBusy(true);
      void done().then(setBusy);
    }
  };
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
            {ticks ? <Tick handled={handled} asleep={busy || !awake} press={tick} /> : null}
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
