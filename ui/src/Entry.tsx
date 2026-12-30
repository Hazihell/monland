import { ArrowSquareOutIcon, CaretDownIcon, CaretRightIcon, CheckIcon, HandPalmIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import * as Md from "../../lib/md.ts";
import { takes_answer, type Asking } from "../../lib/answers.ts";
import type { Waiting } from "../../protocol/app.ts";
import { AddonIcon, Mark, To } from "./AddonLink.tsx";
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

function useDone(mon: string, w: Asking, handled: boolean) {
  const buttons = useRef<HTMLDivElement>(null);
  const { awake, still } = useStill(buttons);
  const { since } = w;
  const [busy, setBusy] = useState<number>();
  const [went, setWent] = useState<number>();
  const [was, setWas] = useState(handled);
  if (was !== handled) {
    setWas(handled);
    setBusy(undefined);
    !handled && setWent(undefined);
  }
  const done = async (): Promise<boolean> => {
    const got = w.$ === "own" ? await api("/api/mons/:id/waits", { id: mon, init: posting({ done: w.key }) })
      : await api("/api/addons/:id/call", { id: w.addon, init: posting({ mon, name: w.done, input: { key: w.key }, pressed: true, stamp: w.stamp }) });
    if (!got.ok) {
      note(failure(got));
      return false;
    }
    const over = !("waits" in got.data && got.data.waits === true);
    over && setWent(since);
    over && mark_drop(mon, w);
    return over;
  };
  const tick = (ev: MouseEvent) => {
    if (ev.nativeEvent.isTrusted && still()) {
      setBusy(since);
      void done().then((over) => !over && setBusy(undefined));
    }
  };
  return { buttons, asleep: busy === since || !awake, tick, went: went === since };
}

function Look({ name, url }: { name: string; url: string }): ReactNode {
  const how = buttonVariants({ variant: "ghost", className: "-ms-2 h-auto min-h-11 max-w-full min-w-0 shrink gap-1 ps-2 pe-0 text-left whitespace-normal text-act-ink wrap-anywhere hover:text-act-ink" });
  return url.startsWith("/") ? <To to={url} className={how}><span className="min-w-0">{name}</span><CaretRightIcon weight="bold" /></To> : <a href={url} target="_blank" rel="noreferrer" className={how}><span className="min-w-0">{name}</span><ArrowSquareOutIcon /></a>;
}

export function Check({ mon, w: now, handled }: { mon: string; w: Put; handled: boolean }): ReactNode {
  const id = useId();
  const told = useMarks((s) => s.sent[sent_name(mon, now)]);
  const w = now.sent === undefined && told !== undefined ? { ...now, sent: told } : now;
  const { buttons, asleep, tick, went } = useDone(mon, w, handled);
  const over = handled && w.sent === undefined;
  const end = "absolute inset-y-0 end-0 flex items-center gap-1 pe-1 whitespace-nowrap ";
  // the buttons stay where they were, unseen, so that the card keeps its height
  const done = (
    <span className="relative">
      <Button variant="outline" className={cn("h-11 px-3 data-disabled:opacity-50", handled && "invisible transition-none")} disabled={asleep} focusableWhenDisabled onClick={tick}>Done</Button>
      {handled && went ? <span className={end + "font-medium text-success"}><CheckIcon weight="bold" />Done</span> : over ? <span className={end + "text-muted-foreground"}>No longer to check</span> : null}
    </span>
  );
  return (
    <Card size="sm" role="article" aria-labelledby={id} className="gap-3">
      <CardContent>
        <div className="relative">
          <p id={id} className={cn("text-lg/6 font-semibold text-pretty wrap-break-word", over && STRUCK)}><Words text={w.text} /><Mark text={w.mark} /></p>
          {w.to === undefined ? null : <To to={w.to} aria-labelledby={id} className="absolute inset-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/30" />}
        </div>
        {w.note === undefined ? null : <div className={cn(PROSE, "mt-1.5 text-pretty wrap-break-word")}><Blocks x={Md.md_parse(w.note)} /></div>}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 has-[>:only-child:empty]:hidden">
          {w.by === null ? null : <From parts={[w.by, <Age since={w.since} />]} />}
          <div className="flex min-w-0 items-center gap-2 text-sm empty:hidden"><Status mon={mon} w={w} off={handled && w.sent === undefined} idle={null} /></div>
        </div>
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
            <p id={id} className={cn("text-pretty wrap-break-word [&_a]:relative [&_a]:z-1", handled && STRUCK)}><Words text={w.text} />{w.$ === "put" ? <Mark text={w.mark} /> : null}</p>
            {to === undefined ? null : <To to={to} aria-labelledby={id} className="absolute inset-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/30" />}
          </div>
          {w.$ === "put" && w.asks !== undefined ? <p className={cn("mt-0.5 text-pretty wrap-break-word", handled ? STRUCK : "text-act-ink")}><Words text={w.asks} /></p> : null}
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
