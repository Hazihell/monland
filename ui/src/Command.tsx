import { ArrowDownIcon, ArrowsClockwiseIcon, CaretDownIcon, CaretRightIcon, CaretUpIcon, ChatCircleTextIcon, CheckIcon, HourglassIcon, MagnifyingGlassIcon, PlayIcon, StopIcon, XIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cpu_said, lasted, memory_said, uses } from "../../lib/figures.ts";
import { text_of } from "../../lib/json.ts";
import { plain } from "../../lib/plain.ts";
import { post } from "../../lib/post.ts";
import { clock } from "../../lib/time.ts";
import type { Row } from "../../lib/tree.ts";
import type { CommandPage, Part, Passed } from "../../protocol/command.ts";
import { api } from "./api.ts";
import { Face } from "./Avatar.tsx";
import { Back } from "./Back.tsx";
import { Blank } from "./Blank.tsx";
import { Dots } from "./Dots.tsx";
import { Button, buttonVariants, Collapsible, CollapsibleContent, CollapsibleTrigger, InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText, Spinner } from "./kit/kit.ts";
import { note, useMonland } from "./monland.ts";
import { ending, ran, unanswered, usePoll, waiting } from "./running.ts";
import { StopCommand } from "./StopCommand.tsx";
import { useNow } from "./Submons.tsx";

const EVERY = 1000;
const HELD = 2 ** 20;
const SEARCHED = 2 ** 21;
const BEHIND = 2 ** 18;
const FOUND = 1000;
const END = 24;
const PASSED = 3;

type Output = { parts: Part[]; kept: boolean };

const held = (parts: Part[]) => parts.reduce((n, p) => n + p.to - p.from, 0);

function added({ parts, kept }: Output, part: Part | null, at_end: boolean): Output {
  const last = parts.at(-1);
  if (part === null) {
    return { parts, kept: kept && parts.length > 0 };
  }
  if (last === undefined || part.from !== last.to) {
    return { parts: [part], kept: true };
  }
  if (part.to === part.from) {
    return { parts: [...parts.slice(0, -1), { ...last, size: part.size }], kept: true };
  }
  const all = [...parts, part];
  while (at_end && all.length > 1 && held(all) > HELD) {
    all.shift();
  }
  return { parts: all, kept: true };
}

function Story({ row, passed, now }: { row: Row; passed: Passed[]; now: number }): ReactNode {
  const end = ran(row) ? ending(row, now) : null;
  const waits = waiting(row);
  const never = row.waits === true;
  const some = passed.slice(-PASSED);
  return (
    <ol className="mt-3.5 grid gap-1.5 text-sm text-muted-foreground tabular-nums *:flex *:gap-2 [&_svg]:mt-0.5 [&_svg]:shrink-0" aria-label="What happened to it">
      {row.asked === undefined ? null : <li className={waits ? "text-foreground" : undefined}><HourglassIcon size={16} />{clock(row.asked, now)} {waits ? "Waits for room" : "Waited for room"}</li>}
      {never ? null : <li><PlayIcon size={16} />{clock(row.since, now)} Started</li>}
      {passed.length > some.length ? <li><ArrowsClockwiseIcon size={16} />Monland restarted {passed.length - some.length} times</li> : null}
      {some.map(({ at, updated }) => <li key={at} className="text-foreground"><ArrowsClockwiseIcon size={16} className="text-act-ink" />{clock(at, now)} Monland {updated ? "updated" : "restarted"}, the command {never ? "kept its place" : "went on"}</li>)}
      {ran(row) ? <li className={end?.bad === true ? "text-destructive" : "text-foreground"}>{end === null ? <CheckIcon size={16} /> : row.how.$ === "stopped" ? <StopIcon size={16} /> : <XIcon size={16} />}{clock(row.at, now)} {end?.said ?? "Ended"}</li> : null}
      {!ran(row) && row.left === true ? <li className="text-foreground"><CheckIcon size={16} />It ended, and what it started still runs</li> : null}
      {!ran(row) && row.unstopped === true ? <li className="text-destructive"><XIcon size={16} />Stop couldn't end all of it. What still runs may be root's.</li> : null}
    </ol>
  );
}

function More({ name, end, children }: { name: string; end?: string; children: ReactNode }): ReactNode {
  return (
    <Collapsible className="border-border not-first:border-t">
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 text-left"><CaretRightIcon size={13} weight="bold" className="text-muted-foreground transition-transform group-data-panel-open:rotate-90" /><span className="font-medium">{name}</span>{end === undefined ? null : <span className="ms-auto text-sm text-muted-foreground tabular-nums">{end}</span>}</CollapsibleTrigger>
      <CollapsibleContent><div className="max-h-48 overflow-y-auto pb-3 ps-5 text-sm">{children}</div></CollapsibleContent>
    </Collapsible>
  );
}

function places(text: string, words: string): number[] {
  const [all, one] = [text.toLowerCase(), words.toLowerCase()];
  const found: number[] = [];
  for (let at = one === "" ? -1 : all.indexOf(one); at !== -1 && found.length < FOUND; at = all.indexOf(one, at + one.length)) {
    found.push(at);
  }
  return found;
}

function Marked({ text, found, length, at }: { text: string; found: number[]; length: number; at: number }): ReactNode {
  const current = useRef<HTMLElement>(null);
  const place = found.at(at);
  useEffect(() => {
    current.current?.scrollIntoView({ block: "center" });
  }, [place, length]);
  return (
    <>
      {found.map((from, i) => (
        <span key={from}>{text.slice(i === 0 ? 0 : found[i - 1] + length, from)}<mark ref={from === place ? current : undefined} className={cn("rounded-xs text-inherit", from === place ? "bg-act/60" : "bg-act/25")}>{text.slice(from, from + length)}</mark></span>
      ))}
      {text.slice(found.length === 0 ? 0 : found[found.length - 1] + length)}
    </>
  );
}

export function Command({ id, back, read }: { id: string; back: string | null; read?: (row: Row) => void }): ReactNode {
  const [told, setTold] = useState<Omit<CommandPage, "part"> | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const [{ parts, kept }, setOutput] = useState<Output>({ parts: [], kept: true });
  const [follow, setFollow] = useState(true);
  const [words, setWords] = useState<string | null>(null);
  const [picked, setPicked] = useState(0);
  const box = useRef<HTMLPreElement>(null);
  const mons = useMonland((s) => s.team);
  const now = useNow(true);
  const row = told?.row;
  const over = row !== undefined && ran(row);
  const waits = row !== undefined && waiting(row);
  const live = row !== undefined && !ran(row) && !waits && row.away !== true && why === null;

  const latest = useRef({ to: undefined as number | undefined, follow, live });
  latest.current = { to: parts.at(-1)?.to, follow, live };
  const ask = useCallback(async (hidden?: AbortSignal) => {
    for (;;) {
      const { to, follow: at_end, live: was_live } = latest.current;
      const got = await api("/api/running/:id", { id, query: to === undefined ? {} : { from: String(to) }, init: { signal: hidden } });
      if (hidden?.aborted === true) {
        return;
      }
      if (!got.ok) {
        setWhy(got.status === 404 ? "This command is no longer kept." : unanswered(got));
        return;
      }
      const { part, ...rest } = got.data;
      setWhy(null);
      setTold(rest);
      read?.(rest.row);
      const far = part !== null && at_end && (part.size - part.to > BEHIND || (was_live && ran(rest.row)));
      setOutput((was) => (far ? { parts: [], kept: true } : added(was, part, at_end)));
      latest.current = { to: far ? undefined : part?.to ?? to, follow: at_end, live: !ran(rest.row) };
      if (part === null || (!far && part.to >= part.size)) {
        return;
      }
    }
  }, [id, read]);
  usePoll(ask, over ? null : EVERY);

  const from = parts.at(0)?.from ?? 0;
  const earlier = useRef(false);
  const load = useCallback(async (hidden?: AbortSignal) => {
    if (earlier.current || from === 0) {
      return;
    }
    earlier.current = true;
    const got = await api("/api/running/:id", { id, query: { before: String(from) }, init: { signal: hidden } });
    earlier.current = false;
    const part = got.ok ? got.data.part : null;
    if (part !== null && part.to > part.from) {
      setOutput((was) => (was.parts.at(0)?.from === part.to ? { ...was, parts: [part, ...was.parts] } : was));
    }
  }, [id, from]);
  const search = useCallback(async (hidden: AbortSignal) => {
    if (words !== null && words !== "" && held(parts) < SEARCHED) {
      await load(hidden);
    }
  }, [words, parts, load]);
  usePoll(search, null);

  const text = useMemo(() => plain(parts.map((p) => p.text).join("")).replace(/\n+$/, ""), [parts]);
  const found = useMemo(() => places(text, words ?? ""), [text, words]);
  const at = found.length === 0 ? 0 : ((picked % found.length) + found.length) % found.length;

  const following = follow && words === null;
  const drawn = row !== undefined;
  const tall = useRef({ from, height: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) {
      return;
    }
    if (following) {
      el.scrollTop = el.scrollHeight;
    } else if (from < tall.current.from) {
      el.scrollTop += el.scrollHeight - tall.current.height;
    }
    tall.current = { from, height: el.scrollHeight };
  }, [text, from, following]);
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null || !following) {
      return undefined;
    }
    // (the text grows too, as its font comes)
    const seen = new ResizeObserver(() => (el.scrollTop = el.scrollHeight));
    [el, ...el.children].forEach((x) => seen.observe(x));
    return () => seen.disconnect();
  }, [following, drawn]);
  const top = useRef(0);
  const scrolled = () => {
    const el = box.current;
    if (el !== null) {
      const up = el.scrollTop < top.current;
      top.current = el.scrollTop;
      const at_end = el.scrollHeight - el.scrollTop - el.clientHeight < END;
      (at_end || up) && setFollow(at_end);
      el.scrollTop < el.clientHeight && void load();
    }
  };

  const find = <Button variant={back === null ? "ghost" : "outline"} size={back === null ? "icon-sm" : "icon-lg"} className="ms-auto text-muted-foreground" aria-label="Find in the output" aria-expanded={words !== null} onClick={() => setWords(words === null ? "" : null)}><MagnifyingGlassIcon className={back === null ? undefined : "size-5"} /></Button>;
  const head = back === null ? null : <header className="head"><Back to={back} label="Back to what runs" />{find}</header>;
  if (row === undefined || told === null) {
    return <>{head}{why === null ? <Spinner className="mx-auto mt-10 text-muted-foreground" /> : <Blank>{why}</Blank>}</>;
  }
  const start = async () => {
    const out = await post("/api/running/" + encodeURIComponent(id) + "/start", {});
    if (out.ok !== true) {
      note(text_of(out.error, "It couldn't be started."));
    }
    void ask();
  };
  const mon = mons.find((m) => m.id === row.mon);
  const count = new Map<string, number>();
  told.programs.forEach((name) => count.set(name, (count.get(name) ?? 0) + 1));
  const empty = !kept ? (!ran(row) && row.away === true ? row.device + " is offline, so its output can't be read now." : "Its output isn't kept.") : over || row.left === true ? row.waits === true ? "It never started." : "It printed nothing." : waits ? "It hasn't started yet." : "Nothing printed yet.";
  return (
    <>
      {head}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto px-5.5 pb-3", back === null && "pt-6")}>
        <h1 className="line-clamp-3 shrink-0 text-2xl/8 font-extrabold tracking-[-0.025em] wrap-anywhere">{row.name}</h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-muted-foreground tabular-nums">
          <Face picture={mon?.picture ?? ""} id={row.mon} mood={over ? "idle" : "working"} size={22} />
          <span className="text-foreground">{mon?.name ?? "A mon"}{row.submon_name === undefined ? "" : ", " + row.submon_name}</span>
          <Dots parts={ran(row) ? [row.waits === true ? "never started" : "took " + lasted(row.at - row.since), told.average === undefined ? null : cpu_said(told.average) + " on average", told.most === undefined ? null : memory_said(told.most) + " at most", row.device === "" ? null : "on " + row.device] : [(waits ? "waits for room, " : row.left === true ? "left running, " : "running ") + lasted(now - row.since), row.stays === true ? "stays on" : null, row.port === undefined ? null : "port " + row.port, ...(row.use === null ? [] : uses(row.use)), told.most === undefined ? null : memory_said(told.most) + " at most so far", row.away === true ? row.device + " is offline" : row.device === "" ? null : "on " + row.device]} />
        </div>
        <Story row={row} passed={told.passed} now={now} />
        <div className="mt-4 flex h-6 shrink-0 items-center gap-3">
          <h2 className="font-sans text-sm font-semibold text-muted-foreground">Output</h2>
          <span className="ms-auto text-sm text-act-ink">
            {!follow ? <Button variant="link" className="relative h-6 px-0 text-act-ink before:absolute before:-inset-2.5" onClick={() => setFollow(true)}><ArrowDownIcon />Go to the end</Button>
              : live ? <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-act" />Live</span> : null}
          </span>
          {back === null ? <span className="-my-1 -me-1.5">{find}</span> : null}
        </div>
        {words === null ? null : (
          <InputGroup className="mt-2 shrink-0 bg-card">
            <InputGroupInput autoFocus aria-label="Find in the output" placeholder="Find in the output" value={words} onChange={(ev) => { setWords(ev.target.value); setPicked(-1); }} onKeyDown={(ev) => { ev.key === "Enter" && setPicked(at + (ev.shiftKey ? -1 : 1)); ev.key === "Escape" && setWords(null); }} />
            <InputGroupAddon align="inline-end">
              <InputGroupText className="tabular-nums" role="status">{words === "" ? "" : found.length === 0 ? "None" : (at + 1) + " of " + found.length + (found.length === FOUND ? "+" : "")}</InputGroupText>
              <InputGroupButton size="icon-sm" aria-label="The one before" disabled={found.length === 0} onClick={() => setPicked(at - 1)}><CaretUpIcon /></InputGroupButton>
              <InputGroupButton size="icon-sm" aria-label="The next one" disabled={found.length === 0} onClick={() => setPicked(at + 1)}><CaretDownIcon /></InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        )}
        <pre ref={box} tabIndex={0} aria-label="Output" onScroll={scrolled} className="mt-2 min-h-48 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-3.5 font-mono text-xs/5.25 wrap-anywhere whitespace-pre-wrap">
          <div>{text === "" ? <span className="text-muted-foreground">{empty}</span> : <Marked text={text} found={found} length={words?.length ?? 0} at={at} />}</div>
        </pre>
        <div className="mt-1 shrink-0">
          <More name="Command and folder">
            <pre className="font-mono text-xs/5 wrap-anywhere whitespace-pre-wrap">{told.command}</pre>
            {told.cwd === "" ? null : <p className="mt-2 text-muted-foreground wrap-anywhere">In {told.cwd}</p>}
          </More>
          {over || told.programs.length === 0 ? null : (
            <More name="What it started" end={told.programs.length + (told.programs.length === 1 ? " program" : " programs")}>
              <ul className="font-mono text-xs/5">{[...count].map(([name, n]) => <li key={name}>{name}{n === 1 ? "" : " × " + n}</li>)}</ul>
            </More>
          )}
        </div>
        {waits ? <Button className="mt-2 h-11 shrink-0 in-[.offline]:opacity-45" onClick={() => void start()}><PlayIcon weight="fill" />Start now</Button> : null}
        <div className="mt-2 flex shrink-0 gap-2 *:flex-1">
          <Link {...(row.submon === undefined ? { to: "/m/$mon", params: { mon: row.mon } } : { to: "/m/$mon/s/$submon", params: { mon: row.mon, submon: row.submon } })} className={cn(buttonVariants({ variant: "outline" }), "h-11")}><ChatCircleTextIcon />Open in the chat</Link>
          {over ? null : <StopCommand row={row} stopped={ask}><Button variant="outline" className="h-11 in-[.offline]:opacity-45"><StopIcon weight="fill" />Stop</Button></StopCommand>}
        </div>
      </div>
    </>
  );
}
