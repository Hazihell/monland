import { CaretRightIcon, CheckCircleIcon, ClockCounterClockwiseIcon, FileTextIcon, HandPalmIcon, PencilSimpleIcon, WarningCircleIcon, XCircleIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Diff } from "../../lib/diff.ts";
import * as Md from "../../lib/md.ts";
import { media_kind, store_file } from "../../lib/media.ts";
import { spec_count, spec_versions, type SpecVersion } from "../../lib/spec.ts";
import { day_short, minute_short } from "../../lib/time.ts";
import type { LineAsk, LineChange, Spec, SpecLine, SpecResult, TodoFile, TodoItem as Todo } from "../../protocol/app.ts";
import { api, failure, posting } from "./api.ts";
import { Back, useBack } from "./Back.tsx";
import { Blank } from "./Blank.tsx";
import { Hint } from "./Hint.tsx";
import {
  Attachment, AttachmentContent, AttachmentDescription, AttachmentMedia, AttachmentTitle, AttachmentTrigger, Button, Collapsible, CollapsibleContent, CollapsibleTrigger,
  Dialog, DialogContent, DialogTitle, Drawer, DrawerContent, DrawerTitle, Item, Progress,
} from "./kit/kit.ts";
import { Blocks, PROSE, useSize } from "./Markdown.tsx";
import { useMedia } from "./media.ts";
import { note, useMonland } from "./monland.ts";
import { useHold } from "./Pages.tsx";
import { Loading, useHeld } from "./Panel.tsx";
import { useSettled } from "./settled.ts";
import { draft_of, Edit, ROOMY, Tick, useTodo } from "./Todo.tsx";
import { viewer_open } from "./Viewer.tsx";
import { ToChat, useAdd, Words } from "./Waiting.tsx";

type Approved = Extract<Spec, { $: "approved" }>;

type Say = (id: string, yes: boolean) => Promise<void>;

// what asks for a yes and was on the page as it opened, or read since; whether
// a yes counts now; and to: the page goes to a change
type Reading = { read: Set<string>; setRead: (id: string) => void; awake: boolean; to: (id: string) => void };

const RESULT: Record<SpecResult["is"], { word: string; tone: string; icon: ReactNode }> = {
  done      : { word: "Done", tone: "text-ok", icon: <CheckCircleIcon weight="fill" className="size-5" /> },
  missing   : { word: "Missing", tone: "text-bad", icon: <XCircleIcon weight="fill" className="size-5" /> },
  different : { word: "Different", tone: "text-bad", icon: <WarningCircleIcon weight="fill" className="size-5" /> },
};

const NUMBER = "w-6 shrink-0 text-end text-muted-foreground tabular-nums";

function File({ file }: { file: TodoFile }): ReactNode {
  const img = useRef<HTMLImageElement>(null);
  const size = useSize(file.url);
  const picture = media_kind(file.url) === "image";
  return (
    <Attachment className="w-full sm:w-auto">
      <AttachmentMedia variant={picture ? "image" : "icon"}>{picture ? <img ref={img} data-picture src={file.url} alt={file.name} /> : <FileTextIcon />}</AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>{file.name}</AttachmentTitle>
        <AttachmentDescription className="min-h-lh">{size}</AttachmentDescription>
      </AttachmentContent>
      {picture
        ? <AttachmentTrigger aria-label={"Open " + file.name} onClick={() => img.current !== null && viewer_open(img.current)} />
        : <AttachmentTrigger aria-label={"Open " + file.name} render={<a href={file.url} {...(store_file(file.url) ? { download: file.name } : { target: "_blank", rel: "noopener" })} />} />}
    </Attachment>
  );
}

function Proof({ n, result }: { n: number; result: SpecResult }): ReactNode {
  const img = useRef<HTMLImageElement>(null);
  const { word, tone, icon } = RESULT[result.is];
  const name = "The picture of line " + n;
  return (
    <div className="flex gap-3 rounded-2xl bg-muted p-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className={cn("flex items-center gap-1.5 font-semibold", tone)}>{icon}{word}</p>
        <div className={cn(PROSE, "mt-1 text-pretty wrap-anywhere")}><Blocks x={Md.md_parse(result.proof)} /></div>
      </div>
      {result.picture === undefined ? null : (
        <Button variant="ghost" className="h-auto shrink-0 cursor-zoom-in self-start rounded-lg p-0" aria-label={name} onClick={() => img.current !== null && viewer_open(img.current)}>
          <img ref={img} data-picture src={result.picture} alt={name} className="h-auto max-h-32 min-h-10 w-auto max-w-32 min-w-18 rounded-lg border border-border object-cover object-top" />
        </Button>
      )}
    </div>
  );
}

function Line({ line }: { line: SpecLine }): ReactNode {
  const { n, text, result } = line;
  const [open, setOpen] = useState(result !== undefined && result.is !== "done");
  const said = <><span className={NUMBER}>{n}</span><span className="min-w-0 flex-1 text-pretty wrap-anywhere">{text}</span></>;
  if (result === undefined) {
    return <div className="flex gap-3 py-2.5">{said}</div>;
  }
  const { word, tone, icon } = RESULT[result.is];
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="flex min-h-11 cursor-pointer gap-3 py-2.5" onClick={(ev) => ev.target instanceof Element && ev.target.closest("a, button") === null && setOpen(!open)}>
        {said}
        <CollapsibleTrigger className={cn("group flex h-lh shrink-0 items-center gap-1.5", tone)} aria-label={"Line " + n + ": " + word}>
          {icon}<CaretRightIcon size={13} weight="bold" className="text-muted-foreground transition-transform group-aria-expanded:rotate-90" />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent className="ms-9 pb-3.5"><Proof n={n} result={result} /></CollapsibleContent>
    </Collapsible>
  );
}

function Wording({ name, pieces, mark }: { name: string; pieces: Array<{ text: string; own: boolean }>; mark: "ins" | "del" }): ReactNode {
  const Mark = mark;
  return (
    <div className="border-border p-3 max-sm:not-first:border-t sm:not-first:border-l">
      <dt className="text-sm font-semibold text-muted-foreground">{name}</dt>
      <dd className="mt-0.5 text-pretty wrap-anywhere">{pieces.map((p, k) => (p.own ? <Mark key={k} className={cn("rounded-sm box-decoration-clone px-0.5 font-medium no-underline", mark === "ins" ? "bg-ok/18" : "bg-bad/14")}>{p.text}</Mark> : p.text))}</dd>
    </div>
  );
}

function Wordings({ was, now, names }: { was: string | null; now: string | null; names: [string, string] }): ReactNode {
  const words = was === null || now === null ? null : Diff.words(was, now);
  return (
    <dl className={cn("grid overflow-hidden rounded-2xl border border-border bg-popover", words !== null && "sm:grid-cols-2")}>
      {was === null ? null : <Wording name={names[0]} pieces={words?.was ?? [{ text: was, own: false }]} mark="del" />}
      {now === null ? null : <Wording name={names[1]} pieces={words?.now ?? [{ text: now, own: false }]} mark="ins" />}
    </dl>
  );
}

type Wants = "change" | "add" | "out";

const WANTS: Record<Wants, { asks: string; no: string; yes: string; holds: string }> = {
  change : { asks: "change", no: "No, keep the old", yes: "Yes, change it", holds: "The old wording holds until you say yes." },
  add    : { asks: "add", no: "No, leave it out", yes: "Yes, add it", holds: "It isn't part of the spec until you say yes." },
  out    : { asks: "take out", no: "No, keep it", yes: "Yes, take it out", holds: "The line holds until you say yes." },
};

const wants = (a: LineAsk): Wants => (a.n === null ? "add" : a.now === null ? "out" : "change");

function Change({ ask, line, name, say, read, setRead, awake, to }: { ask: LineAsk; line: SpecLine | undefined; name: string; say: Say } & Reading): ReactNode {
  const [busy, setBusy] = useState(false);
  const { asks, no, yes, holds } = WANTS[wants(ask)];
  const answer = (on: boolean) => {
    setBusy(true);
    void say(ask.id, on).then(() => setBusy(false));
  };
  const off = { disabled: busy || !awake, focusableWhenDisabled: true };
  return (
    <li id={"ask-" + ask.id} className="scroll-mt-9 border-t border-border py-2.5" role="group" aria-label={name + " asks to " + asks + " " + (line === undefined ? "a line" : "line " + line.n)}>
      <div className="flex gap-3">
        <span className={NUMBER}>{line?.n}</span>
        <p className="min-w-0 flex-1 font-semibold wrap-anywhere text-act-ink">{name} asks to {asks} {line === undefined ? "a line" : "this line"}</p>
        <HandPalmIcon weight="fill" className="mt-0.75 size-5 shrink-0 text-act-ink" />
      </div>
      <div className="mt-2 grid gap-3 pb-1.5 sm:ms-9">
        <Wordings was={line?.text ?? null} now={ask.now} names={["Old", "New"]} />
        <p className="text-sm text-pretty wrap-anywhere"><b className="font-semibold">Why.</b> {ask.why}</p>
        {line?.result === undefined ? null : <Proof n={line.n} result={line.result} />}
        {read.has(ask.id) ? (
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" className="h-11 data-disabled:opacity-50" {...off} onClick={() => answer(false)}>{no}</Button>
            <Button className="h-11 data-disabled:opacity-50" {...off} onClick={() => answer(true)}>{yes}</Button>
          </div>
        ) : <Button className="h-11" onClick={() => { setRead(ask.id); to(ask.id); }}>Read it</Button>}
        <p className="text-sm text-muted-foreground">{read.has(ask.id) ? holds : "This came while you had the page open."}</p>
      </div>
    </li>
  );
}

function Standing({ spec, name, to }: { spec: Approved; name: string; to: Reading["to"] }): ReactNode {
  const many = (is: SpecResult["is"]) => spec.lines.filter((l) => l.result?.is === is).length;
  const at = Math.max(0, ...spec.lines.map((l) => l.result?.at ?? 0));
  const wrong = [[many("missing"), "missing"], [many("different"), "different"]].flatMap(([k, word]) => (k === 0 ? [] : [k + " " + word])).join(", ");
  const [first] = spec.asks;
  const what = first === undefined ? "" : spec.asks.length > 1 ? "asks for " + spec.asks.length + " changes" : "asks to " + WANTS[wants(first)].asks + (first.n === null ? " a line" : " line " + first.n);
  return (
    <>
      <Progress aria-label="Lines done" className="my-2 *:data-[slot=progress-track]:h-2" value={(many("done") / spec.lines.length) * 100} />
      <p className="pb-3 text-sm text-muted-foreground">{at === 0 ? "Not checked yet." : (wrong === "" ? "" : wrong + ". ") + "Checked " + day_short(at) + "."}</p>
      {first === undefined ? null : (
        <Button variant="ghost" className="mb-3 h-auto min-h-11 w-full gap-2.5 rounded-2xl bg-act/12 px-3.5 py-2 text-left text-base font-semibold whitespace-normal text-act-ink hover:bg-act/18 hover:text-act-ink" onClick={() => to(first.id)}>
          <HandPalmIcon weight="fill" className="size-5" /><span className="min-w-0 flex-1 wrap-anywhere">{name} {what}</span><CaretRightIcon weight="bold" className="size-4" />
        </Button>
      )}
    </>
  );
}

const did = ({ was, now, n }: LineChange) => (was === null ? "adding line " + n : now === null ? "taking out line " + n : "a new line " + n);

function Version({ v, open, shut }: { v: SpecVersion; open: boolean; shut: () => void }): ReactNode {
  const roomy = useMedia(ROOMY);
  const { change, lines } = v;
  const title = "Version " + v.v;
  const shown = { open, onOpenChange: (on: boolean) => on || shut() };
  const text = (
    <>
      <p className="mt-0.5 text-sm text-pretty text-muted-foreground">You approved it on {minute_short(v.from)}. Your yes to {did(change)} replaced it on {minute_short(change.at)}.</p>
      <h3 className="mt-4 mb-2 font-sans text-sm font-semibold">What changed: line {change.n}</h3>
      <Wordings was={change.was} now={change.now} names={["Then", "Now"]} />
      <h3 className="mt-5 mb-2 font-sans text-sm font-semibold">{lines.length === 1 ? "Its line as it was" : "All " + lines.length + " lines as they were"}</h3>
      <ol className="text-base">{lines.map((l) => <li key={l.n} className="flex gap-3 border-t border-border py-2.5"><span className={NUMBER}>{l.n}</span><span className="min-w-0 flex-1 text-pretty wrap-anywhere">{l.text}</span></li>)}</ol>
    </>
  );
  const fade = "min-h-0 overflow-y-auto pb-10 mask-[linear-gradient(#000_calc(100%-3rem),transparent)]";
  const heading = "text-xl font-bold tracking-[-0.015em]";
  const close = <Button variant="secondary" className="h-11 px-5 max-sm:w-full" onClick={shut}>Close</Button>;
  return roomy ? (
    <Dialog {...shown}>
      <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-3rem)] grid-rows-[minmax(0,1fr)_auto] sm:max-w-2xl">
        <div className={fade}><DialogTitle className={heading}>{title}</DialogTitle>{text}</div>
        <div className="flex justify-end">{close}</div>
      </DialogContent>
    </Dialog>
  ) : (
    <Drawer showSwipeHandle {...shown}>
      <DrawerContent>
        <div className={cn(fade, "p-4")}><DrawerTitle className={heading}>{title}</DrawerTitle>{text}</div>
        <div className="p-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">{close}</div>
      </DrawerContent>
    </Drawer>
  );
}

function Older({ spec }: { spec: Approved }): ReactNode {
  const versions = spec_versions(spec);
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState(false);
  const chosen = versions.find((v) => v.v === at);
  return (
    <>
      <p className="pb-3 text-sm text-muted-foreground">You approved it on {minute_short(spec.past.at(-1)?.at ?? spec.at)}.</p>
      {versions.map((v) => (
        <Item
          key={v.v} size="xs" className="-mx-3 min-h-11 w-[calc(100%+--spacing(6))] flex-nowrap gap-3 px-3 py-2 text-left text-base hover:bg-muted"
          render={<button type="button" onClick={() => { setAt(v.v); setOpen(true); }} />}
        >
          <ClockCounterClockwiseIcon size={20} className="shrink-0 text-muted-foreground" />
          <span className="flex-1">Version {v.v}<span className="block text-sm text-muted-foreground">Until {minute_short(v.change.at)}</span></span>
          <CaretRightIcon size={16} className="shrink-0 text-muted-foreground" />
        </Item>
      ))}
      {chosen === undefined ? null : <Version v={chosen} open={open} shut={() => setOpen(false)} />}
    </>
  );
}

function Approve({ item, spec, mon, say, read, setRead, awake, top }: { item: Todo; spec: Extract<Spec, { $: "asked" }>; mon: string; say: Say; top: () => void } & Reading): ReactNode {
  const add = useAdd(mon);
  const [busy, setBusy] = useState(false);
  const approve = () => {
    setBusy(true);
    void say(spec.id, true).then(() => setBusy(false));
  };
  return (
    <footer className="mx-(--gut) border-t border-border px-5.5 pt-3 pb-1.5">
      <p className="pb-2.5 text-sm text-pretty text-muted-foreground">{read.has(spec.id) ? "After your yes, no line changes without a new yes from you." : "The spec changed while you had it open."}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" className="h-11" onClick={() => add(item)}>Ask for a change</Button>
        {read.has(spec.id)
          ? <Button className="h-11 data-disabled:opacity-50" disabled={busy || !awake} focusableWhenDisabled onClick={approve}>Approve</Button>
          : <Button className="h-11" onClick={() => { setRead(spec.id); top(); }}>Read it again</Button>}
      </div>
    </footer>
  );
}

function SpecPart({ spec, name, say, over, ...reading }: { spec: Spec; name: string; say: Say; over: boolean } & Reading): ReactNode {
  const asks = spec.$ === "approved" ? spec.asks : [];
  return (
    <>
      <div className="mt-7 flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-bold tracking-[-0.015em]">Spec</h2>
        <span className="text-sm font-semibold tabular-nums">{spec.$ === "approved" ? spec_count(spec) : spec.lines.length + (spec.lines.length === 1 ? " line" : " lines")}</span>
      </div>
      {spec.$ === "approved" ? <Standing spec={spec} name={name} to={reading.to} /> : over ? <p className="mt-1 pb-3 text-sm text-muted-foreground">Not approved.</p> : <p className="mt-1 flex items-center gap-1.5 pb-3 font-semibold text-act-ink"><HandPalmIcon weight="fill" className="size-5" />Waiting for your yes</p>}
      <ol className="border-b border-border">
        {spec.lines.map((l) => {
          const ask = asks.find((a) => a.n === l.n);
          return ask === undefined ? <li key={l.n} className="border-t border-border"><Line key={l.result?.at} line={l} /></li> : <Change key={ask.id} ask={ask} line={l} name={name} say={say} {...reading} />;
        })}
        {asks.filter((a) => a.n === null).map((a) => <Change key={a.id} ask={a} line={undefined} name={name} say={say} {...reading} />)}
      </ol>
      {spec.not === undefined ? null : <p className="py-3.5 text-sm text-pretty wrap-anywhere text-muted-foreground">Not part of it: {spec.not}</p>}
      {spec.$ === "approved" ? <div className={spec.not === undefined ? "pt-3.5" : undefined}><Older spec={spec} /></div> : null}
    </>
  );
}

const stand_of = (page: HTMLElement) => [...page.querySelectorAll("li[id^=ask-]")].flatMap((li) => {
  const { left, right, bottom } = li.getBoundingClientRect();
  return [left, right, bottom + page.scrollTop].map(Math.round);
});

// awake: whether nothing but the owner's own scrolling has put another button
// under their finger for a moment. still: the same as a press comes, which can
// be before the page shows a move. shift: the page moves by itself, or what
// was over it is gone
function useAwake(at: RefObject<HTMLElement | null>, place: string): { awake: boolean; still: () => boolean; shift: () => void } {
  const told = useMonland((s) => s.banner !== null);
  const faded = useMonland((s) => s.faded);
  const intro = useMonland((s) => s.intro);
  const [stand, setStand] = useState<{ changes: number[]; end: number | null }>({ changes: [], end: null });
  const [shifts, setShifts] = useState(0);
  const shift = () => setShifts((n) => n + 1);
  // a picture, a video or a font takes its place only as it loads, and moves
  // what is under it
  useEffect(() => {
    const page = at.current;
    if (page === null) {
      return undefined;
    }
    const watch = new ResizeObserver(() => {
      const { scrollTop, scrollHeight, clientHeight } = page;
      // at the page's end, less under the changes moves them too
      setStand({ changes: stand_of(page), end: scrollTop + clientHeight >= scrollHeight - 1 ? scrollHeight : null });
    });
    [page, ...page.querySelectorAll(":scope > *, :scope > * > *, li")].forEach((el) => watch.observe(el, { box: "border-box" }));
    return () => watch.disconnect();
  }, [at, place]);
  // a press on what lies over the page closes it, and a second one is meant for it too
  useEffect(() => {
    const press = (ev: MouseEvent) => ev.target instanceof Element && ev.target.closest(".page") === null && shift();
    window.addEventListener("click", press, true);
    return () => window.removeEventListener("click", press, true);
  }, []);
  const still = () => {
    const changes = at.current === null ? [] : stand_of(at.current);
    const same = changes.every((x, k) => Math.abs(x - (stand.changes[k] ?? NaN)) < 4);
    if (!same) {
      setStand({ ...stand, changes });
    }
    return same;
  };
  return { awake: useSettled(JSON.stringify([place, stand, shifts, told, faded, intro])) && !intro, still, shift };
}

const asking = (spec: Spec | undefined) => (spec === undefined ? [] : spec.$ === "asked" ? [spec.id] : spec.asks.map((a) => a.id));

function Held({ mon, id }: { mon: string; id: number }): ReactNode {
  const [items, send] = useTodo(useMonland((s) => s.todo), "/api/mons/:id/todo", mon);
  const name = useMonland((s) => s.team.find((m) => m.id === mon)?.name ?? "The mon");
  const back = useBack("/m/" + mon + "/todo");
  const item = items.find((i) => i.id === id);
  const [draft, setDraft] = useState({ id, text: "", topic: "" });
  const [editing, setEditing] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState(() => new Set(asking(item?.spec)));
  const { awake, still, shift } = useAwake(page, JSON.stringify([item, ...read]));
  const reading: Reading = {
    read, awake,
    setRead : (id) => setRead(new Set([...read, id])),
    to      : (id) => { document.getElementById("ask-" + id)?.scrollIntoView({ block: "start" }); shift(); },
  };
  const say: Say = async (what, yes) => {
    if (!still()) {
      return;
    }
    const got = await api("/api/mons/:id/todo/answer", { id: mon, init: posting({ item: id, id: what, yes }) });
    if (!got.ok) {
      note(failure(got));
    }
  };
  const asked = item?.spec?.$ === "asked" && item.state !== "done" ? item.spec : null;
  return (
    <>
      <header className="head">
        <Back to={"/m/" + mon + "/todo"} label="Back" />
        <span className="flex-1" />
        {item === undefined ? null : (
          <>
            <Hint text="Edit the text"><Button variant="outline" size="icon-lg" className="text-muted-foreground" aria-label="Edit the text" onClick={() => { setDraft(draft_of(item)); setEditing(true); }}><PencilSimpleIcon className="size-5" /></Button></Hint>
            <ToChat mon={mon} w={item} variant="outline" />
          </>
        )}
      </header>
      {item === undefined ? <Blank>This item is gone.</Blank> : (
        <div ref={page} className={cn("scroll", asked !== null && "pb-6 mask-[linear-gradient(transparent,black_var(--fade-top),black_calc(100%-3rem),transparent)]")}>
          <div className="px-5.5">
            <div className="-ms-3 flex items-start"><Tick item={item} send={send} /><h1 className="min-w-0 flex-1 pt-1.5 text-2xl/8 font-extrabold tracking-[-0.025em] wrap-anywhere"><Words text={item.text} /></h1></div>
            {item.note === undefined ? null : <div className={cn(PROSE, "mt-1 text-pretty wrap-anywhere")}><Blocks x={Md.md_parse(item.note)} /></div>}
            {item.files === undefined ? null : <div className="mt-3.5 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">{item.files.map((f) => <File key={f.url + f.name} file={f} />)}</div>}
            {item.spec === undefined ? null : <SpecPart spec={item.spec} name={name} say={say} over={item.state === "done"} {...reading} />}
          </div>
        </div>
      )}
      {item === undefined || asked === null ? null : <Approve item={item} spec={asked} mon={mon} say={say} {...reading} top={() => page.current?.scrollTo({ top: 0 })} />}
      <Edit open={editing} draft={draft} set={setDraft} items={items} send={send} close={() => setEditing(false)} closed={shift} removed={back} />
    </>
  );
}

export function TodoPage({ mon, id }: { mon: string; id: number }): ReactNode {
  useHold(mon);
  return (
    <section className="page">
      {useHeld(mon) ? <Held key={mon + "/" + id} mon={mon} id={id} /> : <><header className="head"><Back to={"/m/" + mon + "/todo"} label="Back" /></header><Loading /></>}
    </section>
  );
}
