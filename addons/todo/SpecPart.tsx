import { Collapsible } from "@base-ui/react/collapsible";
import { Progress } from "@base-ui/react/progress";
import { cn } from "cn";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { day, minute } from "./dates.ts";
import { Icon, ICONS } from "./icons.tsx";
import { is_shipped } from "./format.ts";
import { by_part, in_part, spec_count, spec_versions, type Approved, type Ask, type Change, type File, type Filled, type Line, type Result, type Spec, type Version } from "./item.ts";
import { Button, Sheet, SheetTitle, Textarea, useRoomy } from "./kit.tsx";
import type { Piece } from "./shared.ts";
import type { Answer } from "./spec.ts";
import { send, type_words, useGone, useTyped, type Typed } from "./typed.ts";
import { words, type Piece as Word } from "./words.ts";

type Monland = Piece["monland"];

export type Say = (answer: Answer) => Promise<boolean>;

type Reading = { item: string; read: ReadonlySet<string>; setRead: (id: string) => void };

const RESULT: Record<Result["is"], { word: string; tone: string; icon: string }> = {
  done      : { word: "Done", tone: "text-success", icon: ICONS.DONE },
  missing   : { word: "Missing", tone: "text-destructive", icon: ICONS.MISSING },
  different : { word: "Different", tone: "text-destructive", icon: ICONS.DIFFERENT },
};

const NUMBER = "w-6 shrink-0 text-end text-muted-foreground tabular-nums";

const NAME = "text-xl font-bold tracking-[-0.015em]";

function to_ask(id: string): void {
  document.getElementById("ask-" + id)?.scrollIntoView({ block: "start" });
}

function Proof({ monland, n, result }: { monland: Monland; n: number; result: Result }): ReactNode {
  const img = useRef<HTMLImageElement>(null);
  const { word, tone, icon } = RESULT[result.is];
  const name = "The picture of line " + n;
  return (
    <div className="flex gap-3 rounded-2xl bg-muted p-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className={cn("flex items-center gap-1.5 font-semibold", tone)}><Icon d={icon} className="size-5" />{word}</p>
        <div className="mt-1 text-pretty wrap-anywhere"><monland.Markdown text={result.proof} /></div>
      </div>
      {result.picture === undefined ? null : (
        <Button variant="ghost" className="h-auto shrink-0 cursor-zoom-in self-start rounded-lg p-0" aria-label={name} onClick={() => img.current !== null && monland.view(img.current)}>
          <img ref={img} data-picture src={result.picture} alt={name} className="h-auto max-h-32 min-h-10 w-auto max-w-32 min-w-18 rounded-lg border border-border object-cover object-top" />
        </Button>
      )}
    </div>
  );
}

function OneLine({ monland, line: { n, text, result } }: { monland: Monland; line: Line }): ReactNode {
  const [open, setOpen] = useState(result !== undefined && result.is !== "done");
  const said = <><span className={NUMBER}>{n}</span><span className="min-w-0 flex-1 text-pretty wrap-anywhere">{text}</span></>;
  if (result === undefined) {
    return <div className="flex gap-3 py-2.5">{said}</div>;
  }
  const { word, tone, icon } = RESULT[result.is];
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen}>
      <div className="flex min-h-11 cursor-pointer gap-3 py-2.5" onClick={(ev) => ev.target instanceof Element && ev.target.closest("a, button") === null && setOpen(!open)}>
        {said}
        <Collapsible.Trigger className={cn("group flex h-lh shrink-0 items-center gap-1.5", tone)} aria-label={"Line " + n + ": " + word}>
          <Icon d={icon} className="size-5" /><Icon d={ICONS.CARET_BOLD} className="size-[13px] text-muted-foreground transition-transform group-aria-expanded:rotate-90" />
        </Collapsible.Trigger>
      </div>
      <Collapsible.Panel className="ms-9 pb-3.5"><Proof monland={monland} n={n} result={result} /></Collapsible.Panel>
    </Collapsible.Root>
  );
}

function Wording({ name, pieces, mark: Mark }: { name: string; pieces: Word[]; mark: "ins" | "del" }): ReactNode {
  return (
    <div className="border-border p-3 max-sm:not-first:border-t sm:not-first:border-l">
      <dt className="text-sm font-semibold text-muted-foreground">{name}</dt>
      <dd className="mt-0.5 text-pretty wrap-anywhere">{pieces.map((p, k) => (p.differs ? <Mark key={k} className={cn("rounded-sm box-decoration-clone px-0.5 font-medium no-underline", Mark === "ins" ? "bg-success/18" : "bg-destructive/14")}>{p.text}</Mark> : p.text))}</dd>
    </div>
  );
}

function Wordings({ was, now, names }: { was: string | null; now: string | null; names: [string, string] }): ReactNode {
  const both = was === null || now === null ? null : words(was, now);
  return (
    <dl className={cn("grid overflow-hidden rounded-2xl border border-border bg-popover", both !== null && "sm:grid-cols-2")}>
      {was === null ? null : <Wording name={names[0]} pieces={both?.was ?? [{ text: was, differs: false }]} mark="del" />}
      {now === null ? null : <Wording name={names[1]} pieces={both?.now ?? [{ text: now, differs: false }]} mark="ins" />}
    </dl>
  );
}

type Wants = "change" | "add" | "out";

const WANTS: Record<Wants, { asks: string; no: string; yes: string; holds: string }> = {
  change : { asks: "change", no: "No, keep the old", yes: "Yes, change it", holds: "The old wording holds until you say yes." },
  add    : { asks: "add", no: "No, leave it out", yes: "Yes, add it", holds: "It isn't part of the spec until you say yes." },
  out    : { asks: "take out", no: "No, keep it", yes: "Yes, take it out", holds: "The line holds until you say yes." },
};

const wants = (a: Ask): Wants => (a.n === null ? "add" : a.now === null ? "out" : "change");

function Answering({ monland, item, ask, say }: { monland: Monland; item: string; ask: Ask; say: Say }): ReactNode {
  const [writes, setWrites] = useState(false);
  const { words, busy } = useTyped(item, ask);
  const box = useRef<HTMLDivElement>(null);
  const { no, yes, holds } = WANTS[wants(ask)];
  const written = words.trim() !== "";
  const open = writes || words !== "";
  const type = (now: string) => type_words(item, ask, now) || monland.note("This browser has no room left to keep what you write: send it before you leave.");
  const answer = (on?: boolean) => {
    void send(item, { ask, words }, () => say({ id: ask.id, yes: on, ...(written ? { words } : {}) })).then((sent) => sent && setWrites(false));
  };
  // a phone's keyboard, or one more line typed, leaves the buttons in view
  useEffect(() => {
    const show = () => box.current?.matches(":focus-within") === true && box.current.scrollIntoView({ block: "nearest" });
    show();
    window.addEventListener("resize", show);
    return () => window.removeEventListener("resize", show);
  }, [open, words]);
  return (
    <>
      {ask.alone === undefined ? null : <p className="text-sm font-medium wrap-anywhere text-success">Sent {minute(ask.alone.at)}: <span className="whitespace-pre-line">{ask.alone.words}</span></p>}
      <div ref={box} className="grid scroll-my-4 gap-3">
        {open ? (
          <>
            <Textarea aria-label="Your words" placeholder="Your words" rows={1} maxLength={4000} className={cn("max-h-48 wrap-anywhere", written && "border-act bg-act/16 dark:bg-act/16")} autoFocus={writes} readOnly={busy} value={words} onChange={(ev) => type(ev.target.value)} />
            <div className="flex min-h-11 items-center gap-3">
              <p className="min-w-0 flex-1 text-sm text-pretty text-muted-foreground">Your no or yes sends this too. Send sends only this, and is neither.</p>
              {written ? <Button variant="outline" className="h-11 px-5 data-disabled:opacity-50" data-press={"send " + ask.id} disabled={busy} focusableWhenDisabled onClick={() => answer()}>Send</Button> : null}
            </div>
          </>
        ) : <Button variant="outline" className="h-11 justify-self-start px-3.5 text-act-ink hover:text-act-ink" onClick={() => setWrites(true)}><Icon d={ICONS.PENCIL} />Write</Button>}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-11 data-disabled:opacity-50" data-press={"no " + ask.id} disabled={busy} focusableWhenDisabled onClick={() => answer(false)}>{no}</Button>
          <Button className="h-11 data-disabled:opacity-50" data-press={"yes " + ask.id} disabled={busy} focusableWhenDisabled onClick={() => answer(true)}>{yes}</Button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{holds}</p>
    </>
  );
}

function Asking({ monland, item, ask, line, say, read, setRead }: { monland: Monland; ask: Ask; line: Line | undefined; say: Say } & Reading): ReactNode {
  const { asks } = WANTS[wants(ask)];
  const { name } = monland.mon;
  return (
    <li id={"ask-" + ask.id} className="scroll-mt-9 border-t border-border py-2.5" role="group" aria-label={name + " asks to " + asks + " " + (line === undefined ? "a line" : "line " + line.n)}>
      <div className="flex gap-3">
        <span className={NUMBER}>{line?.n}</span>
        <p className="min-w-0 flex-1 font-semibold wrap-anywhere text-act-ink">{name} asks to {asks} {line === undefined ? "a line" : "this line"}</p>
        <Icon d={ICONS.HAND} className="mt-0.75 size-5 text-act-ink" />
      </div>
      <div className="mt-2 grid gap-3 pb-1.5 sm:ms-9">
        <Wordings was={line?.text ?? null} now={ask.now} names={["Old", "New"]} />
        <p className="text-sm text-pretty wrap-anywhere"><b className="font-semibold">Why.</b> {ask.why}</p>
        {line?.result === undefined ? null : <Proof monland={monland} n={line.n} result={line.result} />}
        {read.has(ask.id) ? <Answering monland={monland} item={item} ask={ask} say={say} /> : (
          <>
            <Button className="h-11" data-press={"read " + ask.id} onClick={() => { setRead(ask.id); to_ask(ask.id); }}>Read it</Button>
            <p className="text-sm text-muted-foreground">This came while you had the page open.</p>
          </>
        )}
      </div>
    </li>
  );
}

function Standing({ spec, name }: { spec: Approved; name: string }): ReactNode {
  const many = (is: Result["is"]) => spec.lines.filter((l) => l.result?.is === is).length;
  const at = Math.max(0, ...spec.lines.map((l) => l.result?.at ?? 0));
  const wrong = [[many("missing"), "missing"], [many("different"), "different"]].flatMap(([k, word]) => (k === 0 ? [] : [k + " " + word])).join(", ");
  const [first] = spec.asks;
  const what = first === undefined ? "" : spec.asks.length > 1 ? "asks for " + spec.asks.length + " changes" : "asks to " + WANTS[wants(first)].asks + (first.n === null ? " a line" : " line " + first.n);
  return (
    <>
      <Progress.Root aria-label="Lines done" className="my-2" value={(many("done") / spec.lines.length) * 100}>
        <Progress.Track className="relative flex h-2 w-full items-center overflow-x-hidden rounded-full bg-muted"><Progress.Indicator className="h-full bg-primary transition-all" /></Progress.Track>
      </Progress.Root>
      <p className="pb-3 text-sm text-muted-foreground">{at === 0 ? "Not checked yet." : (wrong === "" ? "" : wrong + ". ") + "Checked " + day(at) + "."}</p>
      {first === undefined ? null : (
        <Button variant="ghost" className="mb-3 h-auto min-h-11 w-full gap-2.5 rounded-2xl bg-primary/12 px-3.5 py-2 text-left text-base font-semibold whitespace-normal text-act-ink hover:bg-primary/18 hover:text-act-ink dark:hover:bg-primary/18" onClick={() => to_ask(first.id)}>
          <Icon d={ICONS.HAND} className="size-5" /><span className="min-w-0 flex-1 wrap-anywhere">{name} {what}</span><Icon d={ICONS.CARET_BOLD} />
        </Button>
      )}
    </>
  );
}

const did = ({ was, now, n }: Change) => (was === null ? "adding line " + n : now === null ? "taking out line " + n : "a new line " + n);

const PART = "font-heading text-lg/7 font-bold tracking-[-0.015em]";

function Picture({ monland, file }: { monland: Monland; file: File }): ReactNode {
  const img = useRef<HTMLImageElement>(null);
  return (
    <figure className="max-w-56 shrink-0">
      <Button variant="ghost" className="h-auto cursor-zoom-in rounded-xl p-0" aria-label={"Open " + file.name} onClick={() => img.current !== null && monland.view(img.current)}>
        <img ref={img} data-picture src={file.url} alt={file.name} className="h-34 w-auto max-w-56 min-w-30 rounded-xl border border-border bg-popover object-cover object-top" />
      </Button>
      <figcaption className="mt-1 text-sm wrap-anywhere text-muted-foreground">{file.name}</figcaption>
    </figure>
  );
}

function Pictures({ monland, part }: { monland: Monland; part: Filled }): ReactNode {
  return part.pictures === undefined ? null : <div role="group" aria-label={"Pictures of " + part.name} className="-mx-5.5 mt-1 flex gap-2.5 overflow-x-auto overscroll-x-contain px-5.5 py-1">{part.pictures.map((p) => <Picture key={p.url + p.name} monland={monland} file={p} />)}</div>;
}

function Older({ spec, v, open, shut }: { spec: Approved; v: Version; open: boolean; shut: () => void }): ReactNode {
  const roomy = useRoomy();
  const { change, lines } = v;
  return (
    <Sheet open={open} close={shut} className="grid-rows-[minmax(0,1fr)_auto] sm:max-w-2xl">
      <div className={cn("min-h-0 overflow-y-auto pb-10 mask-[linear-gradient(#000_calc(100%-3rem),transparent)]", !roomy && "p-4 pb-10")}>
        <SheetTitle className={cn(NAME, roomy && "leading-none")}>{"Version " + v.v}</SheetTitle>
        <p className="mt-0.5 text-sm text-pretty text-muted-foreground">You approved it on {minute(v.from)}. Your yes to {did(change)} replaced it on {minute(change.at)}.</p>
        <h3 className="mt-4 mb-2 font-sans text-sm font-semibold">What changed: line {change.n}</h3>
        <Wordings was={change.was} now={change.now} names={["Then", "Now"]} />
        <h3 className="mt-5 mb-2 font-sans text-sm font-semibold">{lines.length === 1 ? "Its line as it was" : "All " + lines.length + " lines as they were"}</h3>
        {by_part(spec, lines).filter(({ all }) => all.length > 0).map(({ part, all }, k) => (
          <div key={k}>
            {part === null ? null : <h4 className="pt-2 pb-1 font-semibold">{part.name}</h4>}
            <ol className="text-base">{all.map((l) => <li key={l.n} className="flex gap-3 border-t border-border py-2.5"><span className={NUMBER}>{l.n}</span><span className="min-w-0 flex-1 text-pretty wrap-anywhere">{l.text}</span></li>)}</ol>
          </div>
        ))}
      </div>
      <div className={roomy ? "flex justify-end" : "p-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]"}><Button variant="secondary" className="h-11 px-5 max-sm:w-full" onClick={shut}>Close</Button></div>
    </Sheet>
  );
}

function Versions({ spec }: { spec: Approved }): ReactNode {
  const versions = spec_versions(spec);
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState(false);
  const chosen = versions.find((v) => v.v === at);
  return (
    <>
      <p className="pb-3 text-sm text-muted-foreground">You approved it on {minute(spec.past.at(-1)?.at ?? spec.at)}.</p>
      {versions.map((v) => (
        <button key={v.v} type="button" className="-mx-3 flex min-h-11 w-[calc(100%+--spacing(6))] items-center gap-3 rounded-2xl border border-transparent px-3 py-2 text-left text-base transition-colors duration-100 outline-none hover:bg-muted focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50" onClick={() => { setAt(v.v); setOpen(true); }}>
          <Icon d={ICONS.CLOCK} className="size-5 text-muted-foreground" />
          <span className="flex-1">Version {v.v}<span className="block text-sm text-muted-foreground">Until {minute(v.change.at)}</span></span>
          <Icon d={ICONS.CARET} className="text-muted-foreground" />
        </button>
      ))}
      {chosen === undefined ? null : <Older spec={spec} v={chosen} open={open} shut={() => setOpen(false)} />}
    </>
  );
}

function Gone({ monland, item, ask, words }: { monland: Monland; item: string } & Typed): ReactNode {
  const copy = () => void navigator.clipboard.writeText(words).then(() => monland.note("Copied."), () => monland.note("Could not copy: select it and copy it."));
  return (
    <li className="pb-2.5 text-sm sm:ms-9" role="group" aria-label="What you had written">
      <p className="wrap-anywhere">You had written to an earlier ask: <span className="font-medium whitespace-pre-line">{words}</span></p>
      <div className="-ms-3 mt-1 flex gap-1">
        <Button variant="ghost" className="h-11 text-act-ink hover:text-act-ink" onClick={copy}>Copy</Button>
        <Button variant="ghost" className="h-11 text-muted-foreground" onClick={() => type_words(item, ask, "")}>Remove</Button>
      </div>
    </li>
  );
}

function Lines({ monland, lines, asks, gone, say, ...reading }: { monland: Monland; lines: Line[]; asks: Ask[]; gone: Typed[]; say: Say } & Reading): ReactNode {
  const left = (n: number | null) => gone.filter((t) => (lines.some((l) => l.n === t.ask.n) ? t.ask.n : null) === n).map((t) => <Gone key={"gone " + t.ask.id} monland={monland} item={reading.item} {...t} />);
  return (
    <ol className="border-b border-border">
      {lines.map((l) => {
        const ask = asks.find((a) => a.n === l.n);
        return (
          <Fragment key={l.n}>
            {ask === undefined ? <li className="border-t border-border"><OneLine key={l.result?.at} monland={monland} line={l} /></li> : <Asking key={ask.id} monland={monland} ask={ask} line={l} say={say} {...reading} />}
            {left(l.n)}
          </Fragment>
        );
      })}
      {asks.filter((a) => a.n === null).map((a) => <Asking key={a.id} monland={monland} ask={a} line={undefined} say={say} {...reading} />)}
      {left(null)}
    </ol>
  );
}

function Builder({ monland, text }: { monland: Monland; text: string }): ReactNode {
  return (
    <Collapsible.Root className="mt-2">
      <Collapsible.Trigger className="group flex min-h-11 w-full items-center gap-2 text-left font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/30"><Icon d={ICONS.CARET_BOLD} className="size-3.5 text-muted-foreground transition-transform group-aria-expanded:rotate-90" />For the builder</Collapsible.Trigger>
      <Collapsible.Panel className="pb-3.5 text-pretty wrap-anywhere"><monland.Markdown text={text} /></Collapsible.Panel>
    </Collapsible.Root>
  );
}

export function SpecPart({ monland, spec, say, over, bare, ...reading }: { monland: Monland; spec: Spec; say: Say; over: boolean; bare: boolean } & Reading): ReactNode {
  const asks = spec.$ === "approved" ? spec.asks : [];
  const { format } = spec;
  const news = by_part(spec, asks.filter((a) => a.n === null));
  const changes = asks.filter((a) => a.n !== null);
  const part_of = ({ ask }: Typed) => (ask.n === null ? ask.part : spec.lines.find((l) => l.n === ask.n)?.part);
  const gone = by_part(spec, useGone(reading.item, asks).map((t) => ({ ...t, ...in_part(part_of(t)) })));
  return (
    <>
      {bare || (format !== undefined && spec.$ === "asked") ? null : (
        <div className="mt-7 flex items-baseline justify-between gap-3">
          <h2 className={NAME}>Spec</h2>
          <span className="text-sm font-semibold tabular-nums">{spec.$ === "approved" ? spec_count(spec) : spec.lines.length + (spec.lines.length === 1 ? " line" : " lines")}</span>
        </div>
      )}
      {spec.$ === "approved" ? <Standing spec={spec} name={monland.mon.name} /> : over ? <p className={cn("text-sm text-muted-foreground", format === undefined ? "mt-1 pb-3" : "mt-2")}>Not approved.</p> : <p className={cn("flex items-center gap-1.5 font-semibold text-act-ink", format === undefined ? "mt-1 pb-3" : "mt-2")}><Icon d={ICONS.HAND} className="size-5" />Waiting for your yes</p>}
      {format === undefined || is_shipped(format.id) ? null : <p className="text-sm text-muted-foreground">Format: {format.name}</p>}
      {by_part(spec, spec.lines).map(({ part, all }, k) => {
        const lines = <Lines monland={monland} lines={all} asks={[...changes, ...news[k].all]} gone={gone[k].all} say={say} {...reading} />;
        return part === null ? <div key={k}>{lines}</div> : (
          <section key={k} className="pt-5" aria-label={part.name}>
            <h3 className={PART}>{part.name}</h3>
            <Pictures monland={monland} part={part} />
            {part.none !== undefined && all.length === 0 ? <p className="pt-1 text-pretty wrap-anywhere text-muted-foreground">Doesn't apply: {part.none}</p> : null}
            {all.length + news[k].all.length + gone[k].all.length === 0 ? null : <div className="mt-2">{lines}</div>}
          </section>
        );
      })}
      {spec.not === undefined ? null : <p className="py-3.5 text-sm text-pretty wrap-anywhere text-muted-foreground">Not part of it: {spec.not}</p>}
      {spec.$ === "approved" ? <div className={spec.not === undefined ? "pt-3.5" : undefined}><Versions spec={spec} /></div> : null}
      {spec.builder === undefined ? null : <Builder monland={monland} text={spec.builder} />}
    </>
  );
}
