import { AlarmIcon, ArchiveIcon, ArrowClockwiseIcon, ArrowUpIcon, CaretRightIcon, ListChecksIcon, XCircleIcon } from "@phosphor-icons/react";
import { Link, useNavigate } from "@tanstack/react-router";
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
import { note, show } from "./monhive.ts";
import { Blocks } from "./Markdown.tsx";
import { CallBody, ToolIcon } from "./Rows.tsx";
import { todo_left, TodoList, useTodo } from "./Todo.tsx";
import { viewer_open } from "./Viewer.tsx";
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
    return <video className="media" src={url} controls playsInline preload="metadata" aria-label={name} />;
  }
  if (PICTURE.test(name)) {
    return <img className="media" src={url} alt={name} loading="lazy" role="button" tabIndex={0} onClick={(ev) => viewer_open(ev.currentTarget)} onKeyDown={(ev) => ev.key === "Enter" && viewer_open(ev.currentTarget)} />;
  }
  return <a className="pillbtn small" href={url} target="_blank" rel="noreferrer">{name}</a>;
}

// a tool call with its result, folded as the chat folds one
function Step({ name, input, result }: { name: string; input: string; result: { text: string; error: boolean } | undefined }): ReactNode {
  const [open, setOpen] = useState(false);
  const call = Call.call_parse(name + " " + input);

  return (
    <details className={"line" + (result === undefined ? " running" : "")} open={open} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
      <summary>
        <ToolIcon name={AS[name] ?? name} />
        <b>{call.name}</b>
        <span className="arg"><bdi>{Call.call_gist(call)}</bdi></span>
        {result?.error === true ? <XCircleIcon size={17} weight="fill" className="shrink-0 text-bad" aria-label="Failed" /> : null}
        <CaretRightIcon size={13} weight="bold" className="shrink-0 text-dim" />
      </summary>
      {open ? (
        <div className="prose mt-1.5">
          <CallBody call={call} />
          {result === undefined ? null : <Blocks x={Md.md_output(result.text)} />}
        </div>
      ) : null}
    </details>
  );
}

// a message sent to it; why: why it is not taken in, if so
function Sent({ text, why = "" }: { text: string; why?: string }): ReactNode {
  return (
    <div className={"msg user" + (why === "" ? "" : " queued")}>
      <div className="prose"><Blocks x={Md.md_parse(text)} /></div>
      {why === "" ? null : <p className="who">{why}</p>}
    </div>
  );
}

// its new worktree's setup: begun (ok null, text its command), or ended
// (text its output's last lines, shown when it failed)
function Setup({ ok, text }: { ok: boolean | null; text: string }): ReactNode {
  if (ok !== false) {
    return <p className="cap">{ok === null ? "Setting up its worktree" + (text === "" ? "." : ": " + text) : "Its worktree is set up."}</p>;
  }
  return (
    <div>
      <p className="cap text-bad">Its worktree's setup failed:</p>
      <div className="prose mt-1.5"><Blocks x={Md.md_output(text || "(no output)", "output")} /></div>
    </div>
  );
}

function Result({ text }: { text: string }): ReactNode {
  return (
    <div className="msg card gl report">
      <div className="prose"><Blocks x={Md.md_parse(text)} /></div>
    </div>
  );
}

// what one log entry shows; media: the files it made
function Entry({ t, result, media, id }: { t: Told; result: { text: string; error: boolean } | undefined; media: string[]; id: string }): ReactNode {
  const ev = t.ev;
  const shown =
    ev.k === "text" ? <div className="msg reply"><div className="prose"><Blocks x={Md.md_parse(ev.text)} /></div></div>
    : ev.k === "tool" ? <Step name={ev.name} input={ev.input} result={result} />
    : ev.k === "compacted" ? <p className="cap">Its context was compacted.</p>
    : ev.k === "turn" ? <p className="cap text-bad">Its turn failed: {ev.text}</p>
    : ev.k === "limit" ? <p className="cap">Hit a usage limit: it goes on by itself at {clock(ev.until)}.</p>
    : ev.k === "setup" ? <Setup ok={ev.ok} text={ev.text} />
    : ev.k === "end" ? <div className="msg card gl failure"><p>{ev.text}</p></div>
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
    <form className="box gl open" onSubmit={(ev) => { ev.preventDefault(); void send(); }}>
      <div className="words">
        <textarea rows={1} placeholder={hint} aria-label={hint} enterKeyHint={TOUCH ? "enter" : "send"} value={text} onChange={(ev) => setText(ev.target.value)} onKeyDown={key} />
      </div>
      <div className="bar">
        <span className="mid">
          {live ? (
            <span className="seg mode" role="group" aria-label="How it goes in">
              <button type="button" aria-pressed={mode === "steer"} title="Into the run now, at its next step" onClick={() => setMode("steer")}>Steer</button>
              <button type="button" aria-pressed={mode === "queue"} title="After this run ends" onClick={() => setMode("queue")}>Queue</button>
            </span>
          ) : <span className="hint">Starts it again where it left off</span>}
        </span>
        <button type="submit" className="snd" aria-label="Send" disabled={blank || sending}><ArrowUpIcon size={20} weight="bold" /></button>
      </div>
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
  return (
    <nav className="submon-kin" aria-label="Its lead, submons and timers">
      {lead === undefined ? null : <Link to="/m/$mon/s/$submon" params={{ mon, submon: lead.id }}><SubmonFace w={lead} size={22} /><span>Lead <b>{lead.name}</b></span></Link>}
      {below.map((w) => <Link key={w.id} to="/m/$mon/s/$submon" params={{ mon, submon: w.id }}><SubmonFace w={w} size={22} /><b>{w.name}</b><SubmonState w={w} now={now} /></Link>)}
      {timers.map((t) => <span key={t.id} title={timer_line(timer_read(t))}><AlarmIcon size={16} />Timer {clock(Date.parse(t.at), now)}{t.cron === null ? "" : ", then again"}</span>)}
    </nav>
  );
}

function Plan({ id, todo }: { id: string; todo: Item[] }): ReactNode {
  const [items, send] = useTodo(todo, "/api/submons/" + id + "/todo");
  const [open, setOpen] = useState(false);
  const at = items.find((i) => i.state === "doing") ?? items.find((i) => i.state === "open");
  return (
    <details className="submon-todo" open={open} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
      <summary>
        <ListChecksIcon size={18} />
        <span>{items.length === 0 ? "Todo" : at === undefined ? "All done" : at.text}</span>
        {items.length === 0 ? null : <b>{items.length - todo_left(items)}/{items.length}</b>}
        <CaretRightIcon size={13} weight="bold" />
      </summary>
      {open ? <TodoList items={items} send={send} /> : null}
    </details>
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
      flow.push({ key: sent[k].key, node: <Sent text={sent[k].text} why={sent[k].why} /> });
    }
    flow.push({ key: "e" + t.seq, node: <Entry t={t} result={t.ev.k === "tool" ? results.get(t.ev.id) : undefined} media={placed.get(t.seq) ?? []} id={id} /> });
  }
  flow.push(...sent.slice(k).map((m) => ({ key: m.key, node: <Sent text={m.text} why={m.why} /> })));
  return (
    <>
      {all ? null : <div className="row"><button type="button" className="pillbtn small" onClick={earlier}>Earlier</button></div>}
      {flow.map((f) => <div key={f.key} className="row">{f.node}</div>)}
      {told ? <div className="row"><Result text={report} /></div> : null}
      {rest.length === 0 ? null : <div className="row"><p className="cap">Its media</p><div className="mt-2 flex flex-wrap gap-2">{rest.map((m) => <Media key={m} id={id} name={m} />)}</div></div>}
      {waiting.map((m) => <div key={m.id} className="row"><Sent text={m.text} why={m.mode === "queue" ? "Queued for its next run" : "Goes in at its next step"} /></div>)}
      {working ? <div className="row"><p className="wait" role="status" aria-label="Working"><i /><i /><i /></p></div> : null}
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
  const archive = async () => {
    if (!confirm("Archive " + name + "? Its worktree and branch are removed; its record stays.")) {
      return;
    }
    const out = await post("/api/submons/" + id + "/archive", { force: false });
    const sure = out.ok === true || confirm(text_of(out.error, "Could not archive it.") + "\n\nArchive it anyway? Work found nowhere else is lost for good.");
    if (out.ok === true || (sure && (await submon_act(id, "archive", { force: true })) !== null)) {
      archived();
    }
  };
  return (
    <section className="page submon-page">
      <header className="head">
        <Back to={"/m/" + mon + "/running"} label="Back to what runs" />
        {row === undefined ? null : <SubmonFace w={row} size={40} />}
        <h1 title={name}>{name}</h1>
        {stoppable && row !== undefined ? <SubmonStop submons={submons} w={row} /> : null}
        {stopped ? <button type="button" className="round go" aria-label="Resume" title="Resume" onClick={() => void submon_act(id, "resume")}><ArrowClockwiseIcon size={18} weight="bold" /></button> : null}
        {row !== undefined && !live && !led_by(submons, row).some(submon_live) ? <button type="button" className="round gl" aria-label="Archive" title="Archive" onClick={() => void archive()}><ArchiveIcon size={20} /></button> : null}
      </header>
      <div className="submon-sub">
        <p>{row === undefined ? d === null ? "" : d.archived ? "Archived" : STATES[d.status] : <SubmonLine w={row} now={now} how />}</p>
        {d === null || d.branch === "" ? null : <p><bdi className="branch">{d.branch}</bdi></p>}
      </div>
      {row === undefined ? null : <Kin mon={mon} row={row} submons={submons} timers={d?.timers ?? []} now={now} />}
      {d === null || d.archived ? null : <Plan id={id} todo={d.todo} />}
      <div ref={scroll} className="scroll submon-log" onScroll={scrolled}>
        <div>
          {d === null ? <p className="wait" role="status" aria-label="Loading"><i /><i /><i /></p> : <Log d={d} log={log} id={id} live={live} earlier={earlier} />}
        </div>
      </div>
      {row === undefined ? null : <SayBox id={id} name={name} live={live} sent={again} />}
    </section>
  );
}
