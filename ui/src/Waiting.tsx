import { ChatCircleTextIcon, CheckIcon } from "@phosphor-icons/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useState, type MouseEvent, type ReactNode } from "react";
import * as Md from "../../lib/md.ts";
import type * as App from "../../protocol/app.ts";
import { Asked } from "./Asked.tsx";
import { Face } from "./Avatar.tsx";
import { Back, needs_of } from "./Back.tsx";
import type { Entered } from "./Entry.tsx";
import { Hint } from "./Hint.tsx";
import { Button, buttonVariants, Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./kit/kit.ts";
import { short_links, Spans } from "./Markdown.tsx";
import { useMonland } from "./monland.ts";
import { ref_add, type Said } from "./refs.ts";

type Held = { mon: string; name: string; picture: string; w: Entered };
type Whose = { name: string; picture: string; waiting: App.Waiting[] };

const is_entry = (w: App.Waiting): w is Entered => w.$ === "put" || w.$ === "own";
const key = (mon: string, w: Entered) => mon + "/" + (w.$ === "own" ? "" : w.addon) + "/" + w.key;

function useAdd(mon: string): (w: Said, answer?: string) => void {
  const navigate = useNavigate();
  return (w, answer) => {
    ref_add(mon, w, answer);
    void navigate({ to: "/m/$mon", params: { mon }, search: needs_of });
  };
}

export function Words({ text }: { text: string }): ReactNode {
  return <Spans x={short_links(Md.md_spans(text))} />;
}

export function Answers({ mon, w, options, off }: { mon: string; w: Said; options: string[]; off: boolean }): ReactNode {
  const add = useAdd(mon);
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Answers">
      {options.map((o, k) => <Button key={k} variant="outline" className="h-auto min-h-9 max-w-full py-1 text-left whitespace-normal text-act-ink wrap-anywhere" disabled={off} onClick={() => add(w, o)}>{o}</Button>)}
    </div>
  );
}

export function ToChat({ mon, w, say, variant, off }: { mon: string; w: Said; say: string | undefined; variant: "outline"; off: boolean }): ReactNode {
  const add = useAdd(mon);
  return <Hint text="Add to chat"><Button variant={variant} size="icon-lg" className="text-muted-foreground" aria-label="Add to chat" disabled={off} onClick={() => add(w, say)}><ChatCircleTextIcon className="size-5" /></Button></Hint>;
}

export const STRUCK = "text-muted-foreground line-through decoration-muted-foreground/70";

export function Tick({ handled, asleep, press }: { handled: boolean; asleep: boolean; press: (ev: MouseEvent) => void }): ReactNode {
  return <Hint text="Done"><Button variant="outline" size="icon-lg" className={handled ? "border-ok bg-ok text-background dark:bg-ok" : cn("text-muted-foreground", asleep && "data-disabled:opacity-50")} aria-label="Done" aria-pressed={handled} disabled={handled || asleep} focusableWhenDisabled={asleep && !handled} onClick={press}><CheckIcon className="size-5" /></Button></Hint>;
}

export function Waiting(): ReactNode {
  const team = useMonland((s) => s.team).filter((m) => m.archived === 0);
  const live = team.flatMap((m) => m.waiting.filter(is_entry).map((w): Held => ({ mon: m.id, name: m.name, picture: m.picture, w })));
  const pieces = useMonland((s) => s.pieces);
  const [kept, setKept] = useState(() => new Map<string, Held>());
  const fresh = live.filter((h) => JSON.stringify(kept.get(key(h.mon, h.w))) !== JSON.stringify(h));
  if (fresh.length > 0) {
    setKept(new Map([...kept, ...fresh.map((h): [string, Held] => [key(h.mon, h.w), h])]));
  }
  const waiting = new Set(live.map((h) => key(h.mon, h.w)));
  const shown = [...kept.values()].filter(({ mon, w }) => w.$ === "own" || waiting.has(key(mon, w)) || pieces.some((x) => x.addon === w.addon));
  const mons = new Map(team.map((m): [string, Whose] => [m.id, { name: m.name, picture: m.picture, waiting: m.waiting.filter((w) => !is_entry(w)) }]).filter(([, { waiting: asked }]) => asked.length > 0));
  for (const { mon, name, picture, w } of shown.sort((a, b) => a.w.since - b.w.since)) {
    const own = mons.get(mon) ?? { name, picture, waiting: [] };
    mons.set(mon, { ...own, waiting: [...own.waiting, w] });
  }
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
          {[...mons].map(([mon, { name, picture, waiting: all }]) => (
            <div key={mon} role="group" aria-label={name} className="pb-2 first:pt-1">
              <Link to="/m/$mon" params={{ mon }} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "sticky top-4 z-1 mx-5.5 mt-3 mb-2 flex w-fit gap-2 ps-1 font-heading font-bold shadow-sm dark:bg-popover hover:bg-popover dark:hover:bg-popover")}>
                <Face picture={picture} id={mon} size={32} />
                {name}
              </Link>
              <div className="mx-5.5 mt-1 mb-2 grid grid-cols-1 gap-2"><Asked mon={mon} waiting={all} handled={(w) => !waiting.has(key(mon, w))} /></div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
