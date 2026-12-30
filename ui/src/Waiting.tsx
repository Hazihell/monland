import { ChatCircleTextIcon, CheckIcon } from "@phosphor-icons/react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { asked_name, asked_of, is_check, to_check, wanting } from "../../lib/answers.ts";
import { lasted } from "../../lib/figures.ts";
import * as Md from "../../lib/md.ts";
import { clock } from "../../lib/time.ts";
import type { Work } from "../../protocol/app.ts";
import { Mark, To } from "./AddonLink.tsx";
import { Bar } from "./Answers.tsx";
import { Asked } from "./Asked.tsx";
import { Face } from "./Avatar.tsx";
import { Back, needs_of } from "./Back.tsx";
import { Hint } from "./Hint.tsx";
import { done, useDones } from "./done.ts";
import { Badge, Button, buttonVariants, Card, CardContent, Empty, EmptyDescription, EmptyHeader, EmptyTitle, ToggleGroup, ToggleGroupItem } from "./kit/kit.ts";
import { useKept, useWorked, type Kept } from "./kept.ts";
import { short_links, Spans } from "./Markdown.tsx";
import { sent_name, useMarks } from "./marks.ts";
import { useMonland } from "./monland.ts";
import { ref_add, type Said } from "./refs.ts";
import { useStill } from "./settled.ts";
import { submon_seed, useNow } from "./Submons.tsx";

export function Words({ text }: { text: string }): ReactNode {
  return <Spans x={short_links(Md.md_spans(text))} />;
}

export function ToChat({ mon, w, say, variant, off }: { mon: string; w: Said; say: string | undefined; variant: "outline"; off: boolean }): ReactNode {
  const navigate = useNavigate();
  const add = () => {
    ref_add(mon, w, say);
    void navigate({ to: "/m/$mon", params: { mon }, search: needs_of });
  };
  return <Hint text="Add to chat"><Button variant={variant} size="icon-lg" className="text-muted-foreground" aria-label="Add to chat" disabled={off} onClick={add}><ChatCircleTextIcon className="size-5" /></Button></Hint>;
}

export const STRUCK = "text-muted-foreground line-through decoration-muted-foreground/70";

export function Tick({ handled, asleep, press }: { handled: boolean; asleep: boolean; press: (ev: MouseEvent) => void }): ReactNode {
  return <Hint text="Done"><Button variant="outline" size="icon-lg" className={handled ? "border-ok bg-ok text-background dark:bg-ok" : cn("text-muted-foreground", asleep && "data-disabled:opacity-50")} aria-label="Done" aria-pressed={handled} disabled={handled || asleep} focusableWhenDisabled={asleep && !handled} onClick={press}><CheckIcon className="size-5" /></Button></Hint>;
}

type Show = "needs" | "doing" | "check";

const NAMES: Array<[Show, string]> = [["needs", "Needs you"], ["doing", "Doing"], ["check", "To check"]];

// what the page opens on, when it has some
const OPENS: Show[] = ["needs", "check", "doing"];

export function show_of({ show }: Record<string, unknown>): { show?: Show } {
  const [is] = NAMES.find(([key]) => key === show) ?? [];
  return is === undefined ? {} : { show: is };
}

function Rest({ mon, all }: { mon: string; all: Kept[] }): ReactNode {
  const at = useRef<HTMLDivElement>(null);
  const { awake, still } = useStill(at, "*");
  const marks = useMarks((s) => s.kept[mon]?.marks);
  const dones = useDones();
  const left = all.flatMap(({ w, waits }) => (w.$ === "put" && waits && w.sent === undefined && marks?.[asked_name(asked_of(w))] === undefined && dones[sent_name(mon, w)] === undefined ? [w] : []));
  const press = (ev: MouseEvent) => ev.nativeEvent.isTrusted && still() && left.forEach((w) => void done(mon, w));
  return all.length < 2 ? null : (
    <div ref={at} className={cn("mt-1 grid justify-center", left.length === 0 && "invisible")}>
      <Button variant="ghost" className="h-11 px-4 text-muted-foreground data-disabled:opacity-50" disabled={!awake} focusableWhenDisabled onClick={press}><CheckIcon weight="bold" />Done with {left.length === all.length ? "all " + all.length : "the rest"}</Button>
    </div>
  );
}

function By({ by, now }: { by: Work["by"]; now: number }): ReactNode {
  return by.length === 0 ? <span>Nothing runs</span> : by.map(({ text, submon, at, failed }) => (failed === true
    ? <span key={text + at} className="font-medium text-destructive">{text} failed at {clock(at, now)}, nothing else runs</span>
    : <span key={text + at} className="flex items-center gap-1.5">{submon === undefined ? null : <Face picture="" id={submon_seed(submon)} size={18} />}{text}, {lasted(now - at)}</span>));
}

function Worked({ work: { text, mark, to, by }, on }: { work: Work; on: boolean }): ReactNode {
  const id = useId();
  const now = useNow(true);
  return (
    <Card size="sm" role="article" aria-labelledby={id}>
      <CardContent className="relative">
        <p id={id} className={cn("text-lg/6 font-semibold text-pretty wrap-break-word", !on && "text-muted-foreground")}><Words text={text} /><Mark text={mark} /></p>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-pretty text-muted-foreground tabular-nums">{on ? <By by={by} now={now} /> : "Not in Doing any more"}</div>
        <To to={to} aria-labelledby={id} className="absolute inset-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/30" />
      </CardContent>
    </Card>
  );
}

export function Waiting(): ReactNode {
  const team = useMonland((s) => s.team).filter((m) => m.archived === 0);
  const navigate = useNavigate();
  const { show: asked } = useSearch({ strict: false });
  const greeted = useMonland((s) => s.greeted);
  const [first, setFirst] = useState<Show | null>(null);
  const kept = useKept(team);
  const worked = useWorked(team);
  const cards = { needs: kept.filter((x) => !is_check(x.w)), check: kept.filter((x) => is_check(x.w)) };
  const has = { needs: cards.needs.length, check: cards.check.length, doing: worked.length };
  const count = { needs: team.reduce((n, m) => n + wanting(m.waiting), 0), check: team.reduce((n, m) => n + to_check(m.waiting), 0), doing: worked.filter((x) => x.on).length };
  const show = [asked, first, ...OPENS].find((key) => key != null && has[key] > 0) ?? null;
  if (greeted && show !== null && show !== first) {
    setFirst(show);
  }
  const drawn = (mon: string) => {
    if (show === "doing") {
      return worked.filter((x) => x.mon === mon).map((x) => <Worked key={x.work.addon + "/" + x.work.key} {...x} />);
    }
    const its = kept.filter((x) => x.mon === mon && is_check(x.w) === (show === "check"));
    return its.length === 0 ? [] : [<Asked key="all" all={its} />, ...(show === "check" ? [<Rest key="rest" mon={mon} all={its} />] : [])];
  };
  // a mon's place is where its first one came
  const mons = [...new Set((show === "doing" ? worked : show === null ? [] : cards[show]).map((x) => x.mon))];
  return (
    <section className="page barred">
      <header className="head">
        <Back to="/" label="Back to your mons" />
        <h1>Waiting on you</h1>
      </header>
      {show === null ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Nothing waits on you</EmptyTitle>
            <EmptyDescription>What a mon needs from you, an answer, a decision or an approval, shows here. So does what it works on, and what is ready for you to check.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <ToggleGroup spacing={1} aria-label="Show" className="mx-[calc(var(--gut)+1.375rem)] mb-1" value={[show]} onValueChange={([to]) => to !== undefined && void navigate({ to: ".", search: show_of({ show: to }), replace: true })}>
            {NAMES.filter(([key]) => has[key] > 0).map(([key, name]) => <ToggleGroupItem key={key} value={key}>{name}<Badge variant="secondary" className="tabular-nums">{count[key]}</Badge></ToggleGroupItem>)}
          </ToggleGroup>
          <div key={show} className="scroll animate-none mask-[linear-gradient(transparent,black_1rem)]">
            {mons.map((mon) => {
              const { name = "", picture = "" } = team.find((m) => m.id === mon) ?? {};
              return (
                <div key={mon} role="group" aria-label={name} className="pb-2 first:pt-1">
                  <Link to="/m/$mon" params={{ mon }} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "sticky top-4 z-1 mx-5.5 mt-3 mb-2 flex w-fit gap-2 ps-1 font-heading font-bold shadow-sm dark:bg-popover hover:bg-popover dark:hover:bg-popover")}>
                    <Face picture={picture} id={mon} size={32} />
                    {name}
                  </Link>
                  <div className="mx-5.5 mt-1 mb-2 grid grid-cols-1 gap-2">{drawn(mon)}</div>
                </div>
              );
            })}
          </div>
        </>
      )}
      <Bar mons={team.map((m) => m.id)} />
    </section>
  );
}
