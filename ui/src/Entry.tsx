import { ArrowSquareOutIcon, CaretDownIcon, CaretRightIcon, CheckIcon, HandPalmIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import * as Md from "../../lib/md.ts";
import { takes_answer, type Asking } from "../../lib/answers.ts";
import type { Waiting } from "../../protocol/app.ts";
import { AddonIcon, Mark, To } from "./AddonLink.tsx";
import { Answers, Status } from "./Answers.tsx";
import { api } from "./api.ts";
import { Age, From } from "./Asked.tsx";
import { done, done_forget, put_back, useDones } from "./done.ts";
import { Alert, AlertDescription, Button, buttonVariants, Card, CardContent, Collapsible, CollapsibleContent, CollapsibleTrigger, Spinner } from "./kit/kit.ts";
import { Blocks, PROSE } from "./Markdown.tsx";
import { sent_name, useMarks } from "./marks.ts";
import { useMonland } from "./monland.ts";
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
  const name = sent_name(mon, w);
  const at = useDones((s) => s[name]);
  // one done here and taken back elsewhere may wait again as the page opens
  const was = useRef(true);
  useEffect(() => {
    was.current && !handled && done_forget(name);
    was.current = handled;
  }, [name, handled]);
  const press = (does: () => Promise<void>) => (ev: MouseEvent) => void (ev.nativeEvent.isTrusted && still() && does());
  return { buttons, asleep: (handled ? at === "back" : at !== undefined) || !awake, press, went: handled && at !== undefined };
}

function Look({ name, url }: { name: string; url: string }): ReactNode {
  const how = buttonVariants({ variant: "ghost", className: "-ms-2 h-auto min-h-11 max-w-full min-w-0 shrink gap-1 ps-2 pe-0 text-left whitespace-normal text-act-ink wrap-anywhere hover:text-act-ink" });
  return url.startsWith("/") ? <To to={url} className={how}><span className="min-w-0">{name}</span><CaretRightIcon weight="bold" /></To> : <a href={url} target="_blank" rel="noreferrer" className={how}><span className="min-w-0">{name}</span><ArrowSquareOutIcon /></a>;
}

export function Check({ mon, w: now, handled }: { mon: string; w: Put; handled: boolean }): ReactNode {
  const id = useId();
  const told = useMarks((s) => s.sent[sent_name(mon, now)]);
  const w = now.sent === undefined && told !== undefined ? { ...now, sent: told } : now;
  const { buttons, asleep, press, went } = useDone(mon, w, handled);
  const over = handled && w.sent === undefined;
  const end = "absolute inset-y-0 end-0 flex items-center gap-1 pe-1 whitespace-nowrap ";
  // the buttons stay where they were, unseen, so that the card keeps its height
  const ends = (
    <span className="relative">
      <Button variant="outline" className={cn("h-11 px-3 data-disabled:opacity-50", handled && "invisible transition-none")} disabled={handled || asleep} focusableWhenDisabled={!handled} onClick={press(() => done(mon, w))}>Done</Button>
      {went ? (
        <span className={end + "font-medium text-success"}>
          {w.undone === undefined ? null : <Button variant="ghost" className="h-11 px-3 text-foreground data-disabled:opacity-50" disabled={asleep} focusableWhenDisabled onClick={press(() => put_back(mon, w))}>Put back</Button>}
          <CheckIcon weight="bold" />Done
        </span>
      ) : over ? <span className={end + "text-muted-foreground"}>No longer to check</span> : null}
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
      <CardContent ref={buttons}><Answers mon={mon} w={w} off={handled} look={w.look === undefined ? null : <Look {...w.look} />} done={ends} /></CardContent>
    </Card>
  );
}

export function Entry({ mon, w, handled }: { mon: string; w: Asking; handled: boolean }): ReactNode {
  const id = useId();
  const { buttons, asleep, press } = useDone(mon, w, handled);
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
            {ticks ? <Tick handled={handled} asleep={asleep} press={press(() => done(mon, w))} /> : null}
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
