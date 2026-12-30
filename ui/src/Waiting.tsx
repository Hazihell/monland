import { ChatCircleTextIcon, CheckIcon } from "@phosphor-icons/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import type { MouseEvent, ReactNode } from "react";
import * as Md from "../../lib/md.ts";
import { Bar } from "./Answers.tsx";
import { Asked } from "./Asked.tsx";
import { Face } from "./Avatar.tsx";
import { Back, needs_of } from "./Back.tsx";
import { item_add, type Said } from "./draft.ts";
import { Hint } from "./Hint.tsx";
import { Button, buttonVariants, Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./kit/kit.ts";
import { useKept } from "./kept.ts";
import { short_links, Spans } from "./Markdown.tsx";
import { useMonland } from "./monland.ts";

export function Words({ text }: { text: string }): ReactNode {
  return <Spans x={short_links(Md.md_spans(text))} />;
}

export function ToChat({ mon, w, say, variant, off }: { mon: string; w: Said; say: string | undefined; variant: "outline"; off: boolean }): ReactNode {
  const navigate = useNavigate();
  const add = () => {
    item_add(mon, w, say);
    void navigate({ to: "/m/$mon", params: { mon }, search: needs_of });
  };
  return <Hint text="Add to chat"><Button variant={variant} size="icon-lg" className="text-muted-foreground" aria-label="Add to chat" disabled={off} onClick={add}><ChatCircleTextIcon className="size-5" /></Button></Hint>;
}

export const STRUCK = "text-muted-foreground line-through decoration-muted-foreground/70";

export function Tick({ handled, asleep, press }: { handled: boolean; asleep: boolean; press: (ev: MouseEvent) => void }): ReactNode {
  return <Hint text="Done"><Button variant="outline" size="icon-lg" className={handled ? "border-ok bg-ok text-background dark:bg-ok" : cn("text-muted-foreground", asleep && "data-disabled:opacity-50")} aria-label="Done" aria-pressed={handled} disabled={handled || asleep} focusableWhenDisabled={asleep && !handled} onClick={press}><CheckIcon className="size-5" /></Button></Hint>;
}

export function Waiting(): ReactNode {
  const team = useMonland((s) => s.team).filter((m) => m.archived === 0);
  const all = Map.groupBy(useKept(team), (x) => x.mon);
  return (
    <section className="page barred">
      <header className="head">
        <Back to="/" label="Back to your mons" />
        <h1>Waiting on you</h1>
      </header>
      {all.size === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Nothing waits on you</EmptyTitle>
            <EmptyDescription>What a mon needs from you, an answer, a decision or an approval, shows here.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="scroll animate-none mask-[linear-gradient(transparent,black_1rem)]">
          {[...all].map(([mon, its]) => {
            const { name = "", picture = "" } = team.find((m) => m.id === mon) ?? {};
            return (
              <div key={mon} role="group" aria-label={name} className="pb-2 first:pt-1">
                <Link to="/m/$mon" params={{ mon }} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "sticky top-4 z-1 mx-5.5 mt-3 mb-2 flex w-fit gap-2 ps-1 font-heading font-bold shadow-sm dark:bg-popover hover:bg-popover dark:hover:bg-popover")}>
                  <Face picture={picture} id={mon} size={32} />
                  {name}
                </Link>
                <div className="mx-5.5 mt-1 mb-2 grid grid-cols-1 gap-2"><Asked all={its} /></div>
              </div>
            );
          })}
        </div>
      )}
      <Bar mons={team.map((m) => m.id)} />
    </section>
  );
}
