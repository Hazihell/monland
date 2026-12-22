import { AlarmIcon, ArchiveIcon, ArrowClockwiseIcon, ArrowUpIcon, CaretRightIcon, ListChecksIcon } from "@phosphor-icons/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import * as Call from "../../lib/call.ts";
import { get, text_of } from "../../lib/json.ts";
import * as Md from "../../lib/md.ts";
import { type StoredTimer, timer_line, timer_read } from "../../lib/timer.ts";
import * as View from "./view.ts";
import { post } from "../../lib/post.ts";
import { clock } from "../../lib/time.ts";
import { PICTURE, VIDEO } from "../../lib/media.ts";
import type { SubmonDetail, SubmonRow, TodoItem as Item } from "../../protocol/app.ts";
import type { Told } from "../../protocol/hold.ts";
import { api } from "./api.ts";
import { Back } from "./Back.tsx";
import { Hint } from "./Hint.tsx";
import {
  Alert, AlertDescription, AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle, AlertTitle, Badge, Button, buttonVariants, Card, CardContent, Collapsible, CollapsibleContent, CollapsibleTrigger, InputGroup,
  InputGroupAddon, InputGroupButton, InputGroupText, InputGroupTextarea, Marker, MarkerContent, ToggleGroup, ToggleGroupItem,
} from "./kit/kit.ts";
import { note, show } from "./monhive.ts";
import { Blocks } from "./Markdown.tsx";
import { CallBody, Place, Said, ToolLine, Working } from "./Rows.tsx";
import { todo_left, TodoList, useTodo } from "./Todo.tsx";
import { Picture, Video } from "./Viewer.tsx";
import { useNow, useSubmons, submon_act, submon_live, submon_stoppable, led_by, STATES, SubmonFace, SubmonLine, SubmonState, SubmonStop } from "./Submons.tsx";

// one submon's page: what it is and does now, how it runs, its log as
// it comes (newest at the bottom, followed while at the bottom), its
// result and media, and a box to message it

// log entries a page brings
const PAGE = 100;
// how near the bottom still follows what comes, in px
const NEAR = 96;
const TOUCH = matchMedia("(pointer: coarse)").matches;
// what Claude Code calls the tools the chat has icons for
const AS: Record<string, string> = { Bash: "shell", Read: "read", Write: "write", Edit: "edit", MultiEdit: "edit", Grep: "search", Glob: "search" };
// what a log line for each kind of entry never shows
const QUIET = new Set(["began", "heard", "result", "used", "lifted"]);

// the submon as the server has it; "gone": it has none such; null: it
// could not be reached
async function load(id: string, query: Record<string, string>): Promise<SubmonDetail | "gone" | null> {
  const got = await api("/api/submons/:id", { id, query });
  return got.ok ? got.data : got.status === 404 ? "gone" : null;
}

// the submon and its log: the latest page, then what comes after it each
// time its row in the team changes (moved) or again is called, and earlier
// pages as asked
function useDetail(id: string, moved: string): { d: SubmonDetail | null; log: Told[]; gone: boolean; earlier: () => void; again: () => void } {
  const [d, setD] = useState<SubmonDetail | null>(null);
  const [log, setLog] = useState<Told[]>([]);
  const [gone, setGone] = useState(false);
  const [asked, setAsked] = useState(0);
  const last = useRef(-1);
  useEffect(() => {
    let on = true;
    const after = last.current;
    void load(id, after < 0 ? { before: "", n: String(PAGE) } : { after: String(after), n: "1000" }).then((got) => {
      if (!on) {
        return;
      }
      if (got === null || got === "gone") {
        setGone(got === "gone");
        if (got === null) {
          note("Can't reach Monhive: the submon shows again once it can.");
        }
        return;
      }
      setD(got);
      const fresh = got.log.filter((t) => t.seq > last.current);
      last.current = Math.max(last.current, got.log.at(-1)?.seq ?? 0);
      setLog((was) => (after < 0 ? got.log : [...was, ...fresh]));
    });
    return () => {
      on = false;
    };
  }, [id, moved, asked]);
  const earlier = () => {
    const first = log[0]?.seq ?? 0;
    void load(id, { before: String(first), n: String(PAGE) }).then((got) => typeof got === "object" && got !== null && setLog((was) => [...got.log, ...was.filter((t) => t.seq >= first)]));
  };
  return { d, log, gone, earlier, again: () => setAsked((n) => n + 1) };
}

// a media file of the submon's, a picture opening in the viewer
function Media({ id, name }: { id: string; name: string }): ReactNode {
  const url = "/api/submons/" + id + "/media/" + encodeURIComponent(name);
  if (VIDEO.test(name)) {
    return <Video src={url} aria-label={name} />;
  }
  if (PICTURE.test(name)) {
    return <Picture src={url} name={name} />;
  }
  return <a className={buttonVariants({ variant: "outline", size: "sm" })} href={url} target="_blank" rel="noreferrer">{name}</a>;
}

// a tool call with its result, folded as the chat folds one
function Step({ name, input, result }: { name: string; input: string; result: { text: string; error: boolean } | undefined }): ReactNode {
  const call = Call.call_parse(name + " " + input);
  return (
    <ToolLine icon={AS[name] ?? name} name={call.name} gist={Call.call_gist(call)} state={result === undefined ? "running" : result.error ? "error" : undefined}>
      <CallBody call={call} />
      {result === undefined ? null : <Blocks x={Md.md_output(result.text)} />}
    </ToolLine>
  );
}

function Remark({ children }: { children: ReactNode }): ReactNode {
  return <Marker><MarkerContent>{children}</MarkerContent></Marker>;
}

// its new worktree's setup: begun (ok null, text its command), or ended
// (text its output's last lines, shown when it failed)
function Setup({ ok, text }: { ok: boolean | null; text: string }): ReactNode {
  if (ok !== false) {
    return <Remark>{ok === null ? "Setting up its worktree" + (text === "" ? "." : ": " + text) : "Its worktree is set up."}</Remark>;
  }
  return (
    <Alert variant="destructive">
      <AlertTitle>Its worktree's setup failed:</AlertTitle>
      <AlertDescription className="prose"><Blocks x={Md.md_output(text || "(no output)", "output")} /></AlertDescription>
    </Alert>
  );
}

// what one log entry shows; media: the files it made
function Entry({ t, result, media, id }: { t: Told; result: { text: string; error: boolean } | undefined; media: string[]; id: string }): ReactNode {
  const ev = t.ev;
  const shown =
    ev.k === "text" ? <div className="prose"><Blocks x={Md.md_parse(ev.text)} /></div>
    : ev.k === "tool" ? <Step name={ev.name} input={ev.input} result={result} />
    : ev.k === "compacted" ? <Remark>Its context was compacted.</Remark>
    : ev.k === "turn" ? <Alert variant="destructive"><AlertDescription>Its turn failed: {ev.text}</AlertDescription></Alert>
    : ev.k === "limit" ? <Remark>Hit a usage limit: it goes on by itself at {clock(ev.until)}.</Remark>
    : ev.k === "setup" ? <Setup ok={ev.ok} text={ev.text} />
    : ev.k === "end" ? <Alert variant="destructive"><AlertDescription>{ev.text}</AlertDescription></Alert>
    : null;
  return (
    <>
      {shown}
      {media.length === 0 ? null : <div className="mt-2 flex flex-wrap gap-2">{media.map((m) => <Media key={m} id={id} name={m} />)}</div>}
    </>
  );
}

// the box that messages the submon: steer goes into the run at work at
// its next step, queue waits for the run to end; one that ended starts
// again on either; sent: one went
function SayBox({ id, name, live, sent }: { id: string; name: string; live: boolean; sent: () => void }): ReactNode {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<"steer" | "queue">("steer");
  const [sending, setSending] = useState(false);
  const req = useRef(View.uuid());
  const blank = text.trim() === "";
  const send = async () => {
    if (blank || sending) {
      return;
    }
    setSending(true);
    const out = await submon_act(id, "say", { text: text.trim(), request: req.current, mode });
    setSending(false);
    if (out !== null) {
      req.current = View.uuid();
      setText("");
      note(text_of(get(out, "sent"), "Sent."));
      sent();
    }
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key === "Enter" && !ev.shiftKey && !TOUCH && !ev.nativeEvent.isComposing) {
      ev.preventDefault();
      void send();
    }
  };
  const hint = "Message " + name;
  return (
    <form className="relative z-2 mx-auto mb-2 w-[calc(100%-2*var(--side))] max-w-(--line)" onSubmit={(ev) => { ev.preventDefault(); void send(); }}>
      <InputGroup className="bg-card">
        <InputGroupTextarea className="max-h-[40vh] min-h-0" rows={1} placeholder={hint} aria-label={hint} enterKeyHint={TOUCH ? "enter" : "send"} value={text} onChange={(ev) => setText(ev.target.value)} onKeyDown={key} />
        <InputGroupAddon align="block-end">
          {live ? (
            <ToggleGroup size="sm" spacing={0} variant="outline" aria-label="How it goes in" value={[mode]} onValueChange={([to]) => (to === "steer" || to === "queue") && setMode(to)}>
              <Hint text="Into the run now, at its next step"><ToggleGroupItem value="steer">Steer</ToggleGroupItem></Hint>
              <Hint text="After this run ends"><ToggleGroupItem value="queue">Queue</ToggleGroupItem></Hint>
            </ToggleGroup>
          ) : <InputGroupText className="min-w-0"><span className="truncate">Starts it again where it left off</span></InputGroupText>}
          <InputGroupButton type="submit" variant={blank ? "secondary" : "default"} size="icon-sm" className="ms-auto size-9" aria-label="Send" disabled={blank || sending}><ArrowUpIcon weight="bold" /></InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}

// where it stands among its mon's submons: the lead that started it,
// the submons it leads, and the schedules that wake it, each submon and the
// lead opening its page
function Kin({ mon, row, submons, timers, now }: { mon: string; row: SubmonRow; submons: SubmonRow[]; timers: StoredTimer[]; now: number }): ReactNode {
  const lead = submons.find((w) => w.id === row.lead);
  const below = led_by(submons, row);
  if (lead === undefined && below.length === 0 && timers.length === 0) {
    return null;
  }
  const chip = cn(buttonVariants({ variant: "outline", size: "sm" }), "touch-target");
  return (
    <nav className="mx-(--gut) flex scrollbar-none gap-2 overflow-x-auto px-5.5 pt-1.5 pb-3" aria-label="Its lead, submons and timers">
      {lead === undefined ? null : <Link className={chip} to="/m/$mon/s/$submon" params={{ mon, submon: lead.id }}><SubmonFace w={lead} size={20} />Lead {lead.name}</Link>}
      {below.map((w) => <Link key={w.id} className={chip} to="/m/$mon/s/$submon" params={{ mon, submon: w.id }}><SubmonFace w={w} size={20} />{w.name}<span className="font-normal text-muted-foreground"><SubmonState w={w} now={now} /></span></Link>)}
      {timers.map((t) => <Hint key={t.id} text={timer_line(timer_read(t))}><Badge variant="outline" className="h-8 px-3 text-muted-foreground"><AlarmIcon />Timer {clock(Date.parse(t.at), now)}{t.cron === null ? "" : ", then again"}</Badge></Hint>)}
    </nav>
  );
}

function Plan({ id, todo }: { id: string; todo: Item[] }): ReactNode {
  const [items, send] = useTodo(todo, "/api/submons/:id/todo", id);
  const at = items.find((i) => i.state === "doing") ?? items.find((i) => i.state === "open");
  return (
    <Collapsible className="mx-[calc(var(--gut)+1.375rem)] mb-2 rounded-2xl border">
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 px-3.5 text-left text-sm">
        <ListChecksIcon className="size-4 shrink-0 text-act-ink" />
        <span className="min-w-0 flex-1 truncate">{items.length === 0 ? "Todo" : at === undefined ? "All done" : at.text}</span>
        {items.length === 0 ? null : <Badge variant="secondary" className="tabular-nums">{items.length - todo_left(items)}/{items.length}</Badge>}
        <CaretRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent className="max-h-[45dvh] overflow-y-auto overscroll-contain border-t pb-1"><TodoList items={items} send={send} /></CollapsibleContent>
    </Collapsible>
  );
}

// asks before it archives, and once more, saying why, when the server would lose work by it
function Archive({ id, name, done }: { id: string; name: string; done: () => void }): ReactNode {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const ask = () => {
    setWhy(null);
    setOpen(true);
  };
  const archive = async () => {
    if (why !== null) {
      setOpen(false);
      (await submon_act(id, "archive", { force: true })) !== null && done();
      return;
    }
    const out = await post("/api/submons/" + id + "/archive", { force: false });
    out.ok === true ? done() : setWhy(text_of(out.error, "Could not archive it."));
  };
  return (
    <>
      <Hint text="Archive"><Button variant="outline" size="icon-lg" aria-label="Archive" onClick={ask}><ArchiveIcon /></Button></Hint>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{why === null ? "Archive " + name + "?" : "Archive it anyway?"}</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">{why === null ? "Its worktree and branch are removed; its record stays." : why + " Work found nowhere else is lost for good."}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant={why === null ? "default" : "destructive"} onClick={() => void archive()}>{why === null ? "Archive" : "Archive anyway"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// the log and what goes with it: the messages sent, in the order things
// came; its media under the entry that names it, the rest at the end
function Log({ d, log, id, live, earlier }: { d: SubmonDetail; log: Told[]; id: string; live: boolean; earlier: () => void }): ReactNode {
  const working = live && d.limited !== "limit";
  const results = new Map(log.flatMap((t) => (t.ev.k === "result" ? [[t.ev.id, { text: t.ev.text, error: t.ev.error }] as const] : [])));
  const placed = new Map<number, string[]>();
  const rest = d.media.filter((m) => {
    const at = log.find((t) => (t.ev.k === "tool" || t.ev.k === "result") && (t.ev.k === "tool" ? t.ev.input : t.ev.text).includes(m));
    if (at !== undefined) {
      placed.set(at.seq, [...(placed.get(at.seq) ?? []), m]);
    }
    return at === undefined;
  });
  const all = (log[0]?.seq ?? 1) <= 1;
  const from = log[0]?.at ?? 0;
  // each run's first message, and those steered into a run at work or
  // dropped by a stop; one queued is a run's first once taken in
  const sent = [
    ...d.runs.map((r) => ({ key: "run" + r.n, text: r.message, at: r.started, why: "" })),
    ...d.messages.filter((s) => s.heard === -1 || (s.heard === 1 && s.mode !== "queue")).map((s) => ({ key: s.id, text: s.text, at: s.at, why: s.heard === -1 ? "Dropped: it was stopped first" : "" })),
  ].filter((m) => all || m.at >= from).sort((a, b) => a.at - b.at);
  const waiting = d.messages.filter((s) => s.heard === 0);
  const report = d.runs.at(-1)?.result ?? "";
  const told = report !== "" && !live;
  const flow: Array<{ key: string; node: ReactNode }> = [];
  let k = 0;
  // a turn or run that went well shows nothing, and a turn a usage limit
  // cut shows as the limit only
  const shown = log.filter((x) => !QUIET.has(x.ev.k) && !((x.ev.k === "turn" || x.ev.k === "end") && x.ev.ok));
  for (const t of shown.filter((x, i) => !(x.ev.k === "turn" && !x.ev.ok && shown[i + 1]?.ev.k === "limit") && !(told && x.ev.k === "text" && x.ev.text.trim() === report.trim()))) {
    for (; k < sent.length && sent[k].at <= t.at; k++) {
      flow.push({ key: sent[k].key, node: <Said why={sent[k].why}><Blocks x={Md.md_parse(sent[k].text)} /></Said> });
    }
    flow.push({ key: "e" + t.seq, node: <Entry t={t} result={t.ev.k === "tool" ? results.get(t.ev.id) : undefined} media={placed.get(t.seq) ?? []} id={id} /> });
  }
  flow.push(...sent.slice(k).map((m) => ({ key: m.key, node: <Said why={m.why}><Blocks x={Md.md_parse(m.text)} /></Said> })));
  return (
    <>
      {all ? null : <Place><Button variant="outline" size="sm" className="touch-target" onClick={earlier}>Earlier</Button></Place>}
      {flow.map((f) => <Place key={f.key}>{f.node}</Place>)}
      {told ? <Place><Card size="sm"><CardContent className="prose"><Blocks x={Md.md_parse(report)} /></CardContent></Card></Place> : null}
      {rest.length === 0 ? null : <Place><Remark>Its media</Remark><div className="mt-2 flex flex-wrap gap-2">{rest.map((m) => <Media key={m} id={id} name={m} />)}</div></Place>}
      {waiting.map((m) => <Place key={m.id}><Said why={m.mode === "queue" ? "Queued for its next run" : "Goes in at its next step"}><Blocks x={Md.md_parse(m.text)} /></Said></Place>)}
      {working ? <Place><Working /></Place> : null}
    </>
  );
}

export function SubmonPage({ mon, id }: { mon: string; id: string }): ReactNode {
  const navigate = useNavigate();
  const submons = useSubmons(mon);
  const row = submons.find((w) => w.id === id);
  const { d, log, gone, earlier, again } = useDetail(id, row === undefined ? "" : String(row.at));
  const scroll = useRef<HTMLDivElement>(null);
  const held = useRef({ bottom: true, height: 0, first: -1 });
  const live = row !== undefined && submon_live(row);
  const stoppable = row !== undefined && submon_stoppable(submons, row);
  const now = useNow(live);
  useEffect(() => {
    show(mon, false);
    return () => show(null);
  }, [mon]);
  // follows the log while at its bottom; an earlier page keeps the place
  useLayoutEffect(() => {
    const el = scroll.current;
    if (el === null) {
      return;
    }
    const first = log[0]?.seq ?? -1;
    if (held.current.first !== -1 && first < held.current.first) {
      el.scrollTop += el.scrollHeight - held.current.height;
    } else if (held.current.bottom) {
      el.scrollTop = el.scrollHeight;
    }
    held.current = { ...held.current, height: el.scrollHeight, first };
  });
  // a picture or an opened call that grows it keeps it at its bottom too
  useEffect(() => {
    const el = scroll.current;
    const body = el?.firstElementChild;
    if (el === null || body === null || body === undefined) {
      return undefined;
    }
    const grew = new ResizeObserver(() => {
      if (held.current.bottom) {
        el.scrollTop = el.scrollHeight;
      }
      held.current.height = el.scrollHeight;
    });
    grew.observe(body);
    return () => grew.disconnect();
  }, []);
  const scrolled = () => {
    const el = scroll.current;
    if (el !== null) {
      held.current.bottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;
    }
  };
  if (gone) {
    return (
      <section className="page">
        <header className="head"><Back to={"/m/" + mon + "/running"} label="Back to what runs" /><h1>Submon</h1></header>
        <p className="empty">This submon is gone: archived, or never was.</p>
      </section>
    );
  }
  const name = row?.name ?? d?.name ?? "";
  const stopped = row?.status === "failed" || row?.status === "stopped";
  const archived = () => void navigate({ to: "/m/$mon/running", params: { mon }, replace: true });
  return (
    <section className="page">
      <header className="head">
        <Back to={"/m/" + mon + "/running"} label="Back to what runs" />
        {row === undefined ? null : <SubmonFace w={row} size={40} />}
        <Hint text={name}><h1 className="text-[1.375rem] wrap-anywhere max-[30rem]:line-clamp-2 min-[30.01rem]:truncate min-[30.01rem]:text-[1.75rem] min-[30.01rem]:leading-tight">{name}</h1></Hint>
        {stoppable && row !== undefined ? <SubmonStop submons={submons} w={row} /> : null}
        {stopped ? <Hint text="Resume"><Button size="icon-lg" aria-label="Resume" onClick={() => void submon_act(id, "resume")}><ArrowClockwiseIcon weight="bold" /></Button></Hint> : null}
        {row !== undefined && !live && !led_by(submons, row).some(submon_live) ? <Archive id={id} name={name} done={archived} /> : null}
      </header>
      <div className="mx-(--gut) px-5.5 pb-3 text-sm leading-5.5 text-muted-foreground">
        <p>{row === undefined ? d === null ? "" : d.archived ? "Archived" : STATES[d.status] : <SubmonLine w={row} now={now} how />}</p>
        {d === null || d.branch === "" ? null : <p><bdi className="block truncate font-mono text-xs leading-5.5">{d.branch}</bdi></p>}
      </div>
      {row === undefined ? null : <Kin mon={mon} row={row} submons={submons} timers={d?.timers ?? []} now={now} />}
      {d === null || d.archived ? null : <Plan id={id} todo={d.todo} />}
      <div ref={scroll} className="scroll pb-3" onScroll={scrolled}>
        <div>
          {d === null ? <Place><Working label="Loading" /></Place> : <Log d={d} log={log} id={id} live={live} earlier={earlier} />}
        </div>
      </div>
      {row === undefined ? null : <SayBox id={id} name={name} live={live} sent={again} />}
    </section>
  );
}
