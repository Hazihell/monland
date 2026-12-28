import { CaretDownIcon, ChatCircleTextIcon, CheckIcon } from "@phosphor-icons/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useId, useState, type MouseEvent, type ReactNode } from "react";
import * as Md from "../../lib/md.ts";
import type * as App from "../../protocol/app.ts";
import { api, failure, posting } from "./api.ts";
import { Age, Asked } from "./Asked.tsx";
import { Face } from "./Avatar.tsx";
import { Back, needs_of } from "./Back.tsx";
import { Hint } from "./Hint.tsx";
import {
  Alert, AlertDescription, Button, buttonVariants, Card, CardContent, Collapsible, CollapsibleContent, CollapsibleTrigger, Empty, EmptyDescription, EmptyHeader, EmptyTitle, Spinner,
} from "./kit/kit.ts";
import { SpecLine } from "./SpecLine.tsx";
import { Blocks, PROSE, short_links, Spans } from "./Markdown.tsx";
import { note, useMonland } from "./monland.ts";
import { ref_add, type Said } from "./refs.ts";

type Of<K extends App.Waiting["$"]> = Extract<App.Waiting, { $: K }>;
type From<W> = { mon: string; name: string; picture: string; w: W };
type TodoItem = From<Of<"todo">>;
type WaitingItem = TodoItem | From<Of<"put">>;
type Whose = { name: string; picture: string; asked: App.Waiting[]; items: TodoItem[] };

const key_of = (mon: string, w: WaitingItem["w"]) => mon + "/" + (w.$ === "todo" ? w.id : w.addon + "/" + w.key);
const key = (h: WaitingItem) => key_of(h.mon, h.w);
const is_todo = (h: WaitingItem): h is TodoItem => h.w.$ === "todo";

const todo = (mon: string, change: object) => api("/api/mons/:id/todo", { id: mon, init: posting(change) });

export function useAdd(mon: string): (w: Said, answer?: string) => void {
  const navigate = useNavigate();
  return (w, answer) => {
    ref_add(mon, w, answer);
    void navigate({ to: "/m/$mon", params: { mon }, search: needs_of });
  };
}

export function Words({ text }: { text: string }): ReactNode {
  return <Spans x={short_links(Md.md_spans(text))} />;
}

export function Answers({ mon, w, off = false }: { mon: string; w: Said & { options?: string[] }; off?: boolean }): ReactNode {
  const add = useAdd(mon);
  return w.options === undefined ? null : (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Answers">
      {w.options.map((o, k) => <Button key={k} variant="outline" className="h-auto min-h-9 max-w-full py-1 text-left whitespace-normal text-act-ink wrap-anywhere" disabled={off} onClick={() => add(w, o)}>{o}</Button>)}
    </div>
  );
}

export function ToChat({ mon, w, variant, className, off = false }: { mon: string; w: Said; variant: "outline" | "ghost"; className?: string; off?: boolean }): ReactNode {
  const add = useAdd(mon);
  return <Hint text="Add to chat"><Button variant={variant} size="icon-lg" className={cn("text-muted-foreground", className)} aria-label="Add to chat" disabled={off} onClick={() => add(w)}><ChatCircleTextIcon className="size-5" /></Button></Hint>;
}

export const STRUCK = "text-muted-foreground line-through decoration-muted-foreground/70";

export function Tick({ handled, asleep = false, press }: { handled: boolean; asleep?: boolean; press: (ev: MouseEvent) => void }): ReactNode {
  return <Hint text="Done"><Button variant="outline" size="icon-lg" className={handled ? "border-ok bg-ok text-background dark:bg-ok" : cn("text-muted-foreground", asleep && "data-disabled:opacity-50")} aria-label="Done" aria-pressed={handled} disabled={handled || asleep} focusableWhenDisabled={asleep && !handled} onClick={press}><CheckIcon className="size-5" /></Button></Hint>;
}

function Waited({ h, handled, tick }: { h: TodoItem; handled: boolean; tick: () => void }): ReactNode {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null | undefined>(undefined);
  const flip = () => {
    setOpen(!open);
    if (!open && typeof text !== "string") {
      setText(undefined);
      void todo(h.mon, { action: "show" }).then((got) => setText(got.ok ? got.data.todo.find((i) => i.id === h.w.id)?.note ?? "" : null));
    }
  };
  return (
    <Card size="sm" role="article" aria-labelledby={id} className="mx-5.5 mt-1 mb-2 gap-3">
      <Collapsible open={open} onOpenChange={flip}>
        <CardContent onClick={(ev) => h.w.noted && !(ev.target instanceof Element && ev.target.closest("a, button") !== null) && flip()}>
          <p id={id} className={cn("text-pretty wrap-break-word", handled && STRUCK)}><Words text={h.w.text} /></p>
          {h.w.spec === undefined ? null : <div className="mt-1.5"><SpecLine mon={h.mon} id={h.w.id} {...h.w.spec} {...(handled ? { asks: null } : {})} /></div>}
          <div className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
            <Age since={h.w.since} />
            {h.w.noted ? <CollapsibleTrigger render={<Button variant="ghost" size="sm" className="text-act-ink" />}>Note<CaretDownIcon weight="bold" className="size-3.5 transition-transform group-aria-expanded/button:rotate-180" /></CollapsibleTrigger> : null}
            <ToChat mon={h.mon} w={h.w} variant="outline" className="ms-auto" off={handled} />
            {h.w.spec?.asks != null ? null : <Tick handled={handled} press={tick} />}
          </div>
        </CardContent>
        <CollapsibleContent className={cn(PROSE, "px-(--card-spacing) pt-2 text-sm wrap-break-word text-muted-foreground")}>
          {text === undefined ? <Spinner /> : text === null ? <Alert variant="destructive"><AlertDescription>Could not read the note.</AlertDescription></Alert> : <Blocks x={Md.md_parse(text)} />}
        </CollapsibleContent>
      </Collapsible>
      {h.w.options === undefined ? null : <CardContent><Answers mon={h.mon} w={h.w} off={handled} /></CardContent>}
    </Card>
  );
}

export function Waiting(): ReactNode {
  const team = useMonland((s) => s.team).filter((m) => m.archived === 0);
  const live = team.flatMap((m) => m.waiting.flatMap((w): WaitingItem[] => {
    const own = { mon: m.id, name: m.name, picture: m.picture };
    return w.$ === "todo" ? [{ ...own, w }] : w.$ === "put" ? [{ ...own, w }] : [];
  }));
  const pieces = useMonland((s) => s.pieces);
  const [kept, setKept] = useState(() => new Map<string, WaitingItem>());
  const [ticked, setTicked] = useState(() => new Set<string>());
  const fresh = live.filter((h) => JSON.stringify(kept.get(key(h))) !== JSON.stringify(h));
  if (fresh.length > 0) {
    setKept(new Map([...kept, ...fresh.map((h): [string, WaitingItem] => [key(h), h])]));
  }
  const waiting = new Set(live.map(key));
  const addon_on = (addon: string) => pieces.some((x) => x.addon === addon);
  const puts = [...kept.values()].filter(({ mon, w }) => w.$ === "put" && (waiting.has(key_of(mon, w)) || addon_on(w.addon)));
  const mons = new Map(team.map((m): [string, Whose] => [m.id, { name: m.name, picture: m.picture, asked: [...m.waiting.filter((w) => w.$ === "ask" || w.$ === "card"), ...puts.flatMap((h) => (h.mon === m.id ? [h.w] : []))], items: [] }]).filter(([, { asked }]) => asked.length > 0));
  for (const h of [...kept.values()].filter(is_todo).sort((a, b) => a.w.since - b.w.since)) {
    const own = mons.get(h.mon) ?? { name: h.name, picture: h.picture, asked: [], items: [] };
    mons.set(h.mon, { ...own, items: [...own.items, h] });
  }
  const gone = (mon: string, w: App.Waiting) => w.$ === "put" && !waiting.has(key_of(mon, w));
  const tick = (h: TodoItem) => {
    setTicked((all) => new Set(all).add(key(h)));
    void todo(h.mon, { action: "update", items: [{ id: h.w.id, state: "done" }] }).then((got) => {
      if (!got.ok) {
        note(failure(got));
        setTicked((all) => new Set([...all].filter((k) => k !== key(h))));
      }
    });
  };
  return (
    <section className="page">
      <header className="head">
        <Back to="/" label="Back to your mons" />
        <h1>Waiting on you</h1>
      </header>
      {mons.size === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Nothing waits on you</EmptyTitle>
            <EmptyDescription>What a mon needs from you, an answer, a decision or an approval, shows here.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="scroll animate-none mask-[linear-gradient(transparent,black_1rem)]">
          {[...mons].map(([mon, { name, picture, asked, items }]) => (
            <div key={mon} role="group" aria-label={name} className="pb-2 first:pt-1">
              <Link to="/m/$mon" params={{ mon }} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "sticky top-4 z-1 mx-5.5 mt-3 mb-2 flex w-fit gap-2 ps-1 font-heading font-bold shadow-sm dark:bg-popover hover:bg-popover dark:hover:bg-popover")}>
                <Face picture={picture} id={mon} size={32} />
                {name}
              </Link>
              {asked.length > 0 ? <div className="mx-5.5 mt-1 mb-2 grid grid-cols-1 gap-2"><Asked mon={mon} waiting={asked} handled={(w) => gone(mon, w)} /></div> : null}
              {items.map((h) => <Waited key={key(h)} h={h} handled={!waiting.has(key(h)) || ticked.has(key(h))} tick={() => tick(h)} />)}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
