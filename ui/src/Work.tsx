import { AlarmIcon, ArchiveIcon, ArrowUpIcon, CaretRightIcon, ListChecksIcon, PlayIcon, StopIcon, XCircleIcon } from "@phosphor-icons/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import * as Call from "../../Call.ts";
import { get, text_of } from "../../Json.ts";
import * as Md from "../../Md.ts";
import { timer_line, type Timer } from "../../Timer.ts";
import * as View from "../../View.ts";
import type { Item } from "../../Todo.ts";
import type { Told } from "../../Wire.ts";
import { Back } from "./Back.tsx";
import { note, show } from "./Montroop.ts";
import { Blocks } from "./Markdown.tsx";
import { CallBody, ToolIcon } from "./Rows.tsx";
import { todo_left, TodoList, useTodo } from "./Todo.tsx";
import { viewer_open } from "./Viewer.tsx";
import { useNow, useWorks, work_act, work_live, work_stop, work_stoppable, work_workers, STATES, WorkFace, WorkHow, WorkLine, WorkState } from "./Works.tsx";

// one subagent's page: what it is and does now, how it runs, its log as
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

// the subagent as the server has it; "gone": it has none such; null: it
// could not be reached
async function load(id: string, query: string): Promise<View.SessionPage | "gone" | null> {
  const res = await fetch("/api/sessions/" + id + "?" + query).catch(() => null);
  return res?.status === 404 ? "gone" : res?.ok === true ? ((await res.json()) as View.SessionPage) : null;
}

// the subagent and its log: the latest page, then what comes after it each
// time its row in the team changes (moved) or again is called, and earlier
// pages as asked
function useDetail(id: string, moved: string): { d: View.SessionPage | null; log: Told[]; gone: boolean; earlier: () => void; again: () => void } {
  const [d, setD] = useState<View.SessionPage | null>(null);
  const [log, setLog] = useState<Told[]>([]);
  const [gone, setGone] = useState(false);
  const [asked, setAsked] = useState(0);
  const last = useRef(-1);
  useEffect(() => {
    let on = true;
    const after = last.current;
    void load(id, after < 0 ? "before=&n=" + PAGE : "after=" + after + "&n=1000").then((got) => {
      if (!on) {
        return;
      }
      if (got === null || got === "gone") {
        setGone(got === "gone");
        if (got === null) {
          note("Can't reach Montroop: the submon shows again once it can.");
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
    void load(id, "before=" + first + "&n=" + PAGE).then((got) => typeof got === "object" && got !== null && setLog((was) => [...got.log, ...was.filter((t) => t.seq >= first)]));
  };
  return { d, log, gone, earlier, again: () => setAsked((n) => n + 1) };
}

// a media file of the subagent's, a picture opening in the viewer
function Media({ id, name }: { id: string; name: string }): ReactNode {
  const url = "/api/sessions/" + id + "/media/" + encodeURIComponent(name);
  if (View.VIDEO.test(name)) {
    return <video className="media" src={url} controls playsInline preload="metadata" aria-label={name} />;
  }
  if (View.PICTURE.test(name)) {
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
        <CaretRightIcon size={13} weight="bold" className={"shrink-0 text-dim" + (open ? " rotate-90" : "")} />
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
      <p className="who"><b>Result</b></p>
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
    : ev.k === "limit" ? <p className="cap">Hit a usage limit: it goes on by itself at {View.clock(ev.until)}.</p>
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

// the box that messages the subagent: steer goes into the run at work at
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
    const out = await work_act(id, "say", { text: text.trim(), request: req.current, mode });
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

// where it stands among its agent's subagents: the lead that started it,
// the workers it leads, and the schedules that wake it, each worker and the
// lead opening its page
function Kin({ agent, row, works, timers, now }: { agent: string; row: View.SessionRow; works: View.SessionRow[]; timers: Timer[]; now: number }): ReactNode {
  const lead = works.find((w) => w.id === row.parent);
  const below = work_workers(works, row);
  if (lead === undefined && below.length === 0 && timers.length === 0) {
    return null;
  }
  return (
    <nav className="work-kin" aria-label="Its lead, workers and schedules">
      {lead === undefined ? null : <Link to="/a/$agent/w/$id" params={{ agent, id: lead.id }}><WorkFace w={lead} size={22} /><span>Lead <b>{lead.name}</b></span></Link>}
      {below.map((w) => <Link key={w.id} to="/a/$agent/w/$id" params={{ agent, id: w.id }}><WorkFace w={w} size={22} /><b>{w.name}</b><WorkState w={w} now={now} /></Link>)}
      {timers.map((t) => <span key={t.id} title={timer_line(t)}><AlarmIcon size={16} />Wakes {View.clock(Date.parse(t.at), now)}{t.cron === null ? "" : ", then again"}</span>)}
    </nav>
  );
}

function Plan({ id, todo }: { id: string; todo: Item[] }): ReactNode {
  const [items, send] = useTodo(todo, "/api/sessions/" + id + "/todo");
  const [open, setOpen] = useState(false);
  const at = items.find((i) => i.state === "doing") ?? items.find((i) => i.state === "open");
  return (
    <details className="work-todo" open={open} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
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
function Log({ d, log, id, live, earlier }: { d: View.SessionPage; log: Told[]; id: string; live: boolean; earlier: () => void }): ReactNode {
  const working = live && d.waits !== "limit";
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
    ...d.runs.map((r) => ({ key: "run" + r.n, text: r.prompt, at: r.started, why: "" })),
    ...d.says.filter((s) => s.heard === -1 || (s.heard === 1 && s.mode !== "queue")).map((s) => ({ key: s.id, text: s.text, at: s.at, why: s.heard === -1 ? "Dropped: it was stopped first" : "" })),
  ].filter((m) => all || m.at >= from).sort((a, b) => a.at - b.at);
  const waiting = d.says.filter((s) => s.heard === 0);
  const report = d.runs.at(-1)?.report ?? "";
  const told = report !== "" && !live;
  const flow: Array<{ key: string; node: ReactNode }> = [];
  let k = 0;
  // a turn or run that went well shows nothing, and a turn a usage limit
  // cut shows as the limit only
  const shown = log.filter((x) => !QUIET.has(x.ev.k) && !((x.ev.k === "turn" || x.ev.k === "end") && x.ev.ok));
  // and the reply that is its report shows only as its result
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

export function WorkPage({ agent, id }: { agent: string; id: string }): ReactNode {
  const navigate = useNavigate();
  const works = useWorks(agent);
  const row = works.find((w) => w.id === id);
  const { d, log, gone, earlier, again } = useDetail(id, row === undefined ? "" : String(row.at));
  const scroll = useRef<HTMLDivElement>(null);
  const held = useRef({ bottom: true, height: 0, first: -1 });
  const live = row !== undefined && work_live(row);
  const stoppable = row !== undefined && work_stoppable(works, row);
  const now = useNow(live);
  useEffect(() => {
    show(agent, false);
    return () => show(null);
  }, [agent]);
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
        <header className="head"><Back to={"/a/" + agent + "/running"} label="Back to what runs" /><h1 className="truncate">Submon</h1></header>
        <p className="empty">This submon is gone: archived, or never was.</p>
      </section>
    );
  }
  const name = row?.name ?? d?.name ?? "";
  const stopped = row?.status === "failed" || row?.status === "stopped";
  const archived = () => void navigate({ to: "/a/$agent/running", params: { agent }, replace: true });
  const archive = async () => {
    if (!confirm("Archive " + name + "? Its worktree and branch are removed; its record stays.")) {
      return;
    }
    const out = await View.post("/api/sessions/" + id + "/archive", { force: false });
    const sure = out.ok === true || confirm(text_of(out.error, "Could not archive it.") + "\n\nArchive it anyway? Work found nowhere else is lost for good.");
    if (out.ok === true || (sure && (await work_act(id, "archive", { force: true })) !== null)) {
      archived();
    }
  };
  return (
    <section className="page work-page">
      <header className="head">
        <Back to={"/a/" + agent + "/running"} label="Back to what runs" />
        {row === undefined ? null : <WorkFace w={row} size={40} />}
        <h1 className="truncate">{name}</h1>
      </header>
      <div className="work-meta">
        <div className="work-sub">
          {row === undefined ? <p>{d === null ? "" : d.archived ? "Archived" : STATES[d.status]}</p> : <WorkHow w={row} lead={<WorkLine w={row} now={now} />} />}
          {d === null ? null : <bdi className="branch">{d.branch}</bdi>}
        </div>
        {stoppable && row !== undefined ? <button type="button" className="round small gl" aria-label="Stop" title="Stop" onClick={() => work_stop(works, row)}><StopIcon size={18} weight="fill" /></button> : null}
        {stopped ? <button type="button" className="round small go" aria-label="Resume" title="Resume" onClick={() => void work_act(id, "resume")}><PlayIcon size={18} weight="fill" /></button> : null}
        {row !== undefined && !live && !work_workers(works, row).some(work_live) ? <button type="button" className="round small gl" aria-label="Archive" title="Archive" onClick={() => void archive()}><ArchiveIcon size={20} /></button> : null}
      </div>
      {row === undefined ? null : <Kin agent={agent} row={row} works={works} timers={d?.timers ?? []} now={now} />}
      {d === null || d.archived ? null : <Plan id={id} todo={d.todo} />}
      <div ref={scroll} className="scroll work-log" onScroll={scrolled}>
        <div>
          {d === null ? <p className="wait" role="status" aria-label="Loading"><i /><i /><i /></p> : <Log d={d} log={log} id={id} live={live} earlier={earlier} />}
        </div>
      </div>
      {row === undefined ? null : <SayBox id={id} name={name} live={live} sent={again} />}
    </section>
  );
}
