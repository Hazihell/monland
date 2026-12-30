import { ArrowUpIcon, PencilSimpleIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { create } from "zustand";
import { asked_name, asked_of, is_check, NOT_RIGHT, takes_answer, type Asking } from "../../lib/answers.ts";
import { clock } from "../../lib/time.ts";
import type { Reply } from "../../protocol/app.ts";
import { Age } from "./Asked.tsx";
import { Button, Textarea } from "./kit/kit.ts";
import { failed_of, mark, marked, page_left, said_of, send, shown_gone, to_go, useMarks, was_marked, type Mark } from "./marks.ts";
import { note, useMonland } from "./monland.ts";
import { counts, useSettled, useStill } from "./settled.ts";

function useMark(mon: string, w: Asking): Mark | undefined {
  return useMarks((s) => s.kept[mon]?.marks[asked_name(asked_of(w))]);
}

const CHIP = "h-auto min-h-10 max-w-full px-3.5 py-1.5 text-left whitespace-normal text-act-ink wrap-anywhere hover:text-act-ink";
const ON = "border-act bg-act/16 hover:bg-act/20 dark:border-act dark:bg-act/16 dark:hover:bg-act/20";

function Replies({ mon, w, off }: { mon: string; w: Asking; off: boolean }): ReactNode {
  const had = useMark(mon, w);
  const settled = useSettled(w.stamp);
  const [writes, setWrites] = useState(false);
  const mine = had !== undefined && (had.pick !== undefined || had.words !== undefined) && (off || had.w.stamp === w.stamp) ? had : undefined;
  const { pick, words }: Reply = mine ?? w.sent ?? {};
  const options = w.options ?? [];
  const lined = options.length === 0 || writes || words !== undefined;
  const dim = off || (mine === undefined && w.sent !== undefined);
  const chip = (on: boolean) => ({ variant: "outline", disabled: off || !settled, focusableWhenDisabled: !off, className: cn(CHIP, on ? ON : dim && "opacity-45", on && "disabled:opacity-100") } as const);
  return (
    <div className="grid gap-2" role="group" aria-label="Answers">
      {options.length === 0 ? null : (
        <div className="flex flex-wrap gap-2">
          {options.map((o) => <Button key={o} {...chip(o === pick)} aria-pressed={o === pick} onClick={() => mark(mon, w, { pick: o === pick ? undefined : o, words })}>{o}</Button>)}
          {lined ? null : <Button {...chip(false)} onClick={() => setWrites(true)}><PencilSimpleIcon />Write</Button>}
        </div>
      )}
      {lined ? <Textarea aria-label="Your answer" placeholder="Your answer" rows={1} maxLength={4000} className={cn("min-h-11 rounded-2xl py-2 wrap-anywhere", (words ?? "") !== "" && ON)} autoFocus={writes} readOnly={off} value={words ?? ""} onFocus={() => setWrites(true)} onChange={(ev) => mark(mon, w, { pick, words: ev.target.value })} onBlur={() => mine?.words?.trim() === "" && mark(mon, w, { pick })} /> : null}
    </div>
  );
}

function Verdict({ mon, w, off, look, done }: { mon: string; w: Asking; off: boolean; look?: ReactNode; done?: ReactNode }): ReactNode {
  const had = useMark(mon, w);
  const settled = useSettled(w.stamp);
  const [draft, setDraft] = useState("");
  const [writes, setWrites] = useState(false);
  const { pick, words = "" }: Reply = had?.w.stamp === w.stamp ? had : w.sent ?? {};
  const on = pick === NOT_RIGHT;
  const gone = off && (!on || w.sent === undefined);
  const flip = () => {
    setDraft(on ? words : "");
    setWrites(!on);
    mark(mon, w, on ? {} : { pick: NOT_RIGHT, words: draft });
  };
  return (
    <div className="grid gap-3" role="group" aria-label="Your verdict">
      <div className="flex flex-wrap items-center gap-2">
        {look}
        <span className="ms-auto flex gap-2">
          <Button variant="outline" className={cn("h-11 px-3", on && ON + " text-act-ink hover:text-act-ink disabled:opacity-100", gone && "invisible transition-none")} aria-pressed={on} disabled={off || !settled} focusableWhenDisabled={!off} onClick={flip}>{NOT_RIGHT}</Button>
          {done}
        </span>
      </div>
      {on ? <Textarea aria-label="What isn't right" placeholder="What isn't right?" rows={1} maxLength={4000} className={cn("min-h-11 rounded-2xl py-2 wrap-anywhere", words !== "" && ON)} autoFocus={writes} readOnly={off} value={words} onChange={(ev) => mark(mon, w, { pick, words: ev.target.value })} /> : null}
    </div>
  );
}

function Copy({ text }: { text: string }): ReactNode {
  const copy = () => void navigator.clipboard.writeText(text).then(() => note("Copied."), () => note("Could not copy: select it and copy it."));
  return <Button variant="ghost" size="sm" className="shrink-0 text-act-ink" onClick={copy}>Copy</Button>;
}

// an addon turned off or on is gone or back a moment before or after its questions
const GONE_MS = 1000;

export function Status({ mon, w, off, idle = <span className="min-w-0 flex-1"><Age since={w.since} /></span> }: { mon: string; w: Asking; off: boolean; idle?: ReactNode }): ReactNode {
  const had = useMark(mon, w);
  const failed = useMarks((s) => failed_of(w, s.kept[mon]));
  const name = useMonland((s) => s.team.find((m) => m.id === mon)?.name ?? "");
  const was = off && had !== undefined ? said_of(had) || had.was : was_marked(w, had);
  const gone = off && had !== undefined;
  useEffect(() => {
    const seen = setTimeout(() => gone && shown_gone(mon, w), GONE_MS);
    return () => clearTimeout(seen);
  }, [gone, mon, w]);
  const says = "min-w-0 flex-1 font-medium text-pretty wrap-anywhere ";
  if (failed !== undefined && !off) {
    return <span className={says + "text-destructive"}>{failed === null ? "Not sent, " + name + " wasn't reached" : "Not sent. " + failed}</span>;
  }
  if (was !== undefined && was !== "") {
    return (
      <>
        <span className={says + "text-foreground"}>{off ? "No longer asked" : name + " changed the question"}. You had marked: <span className="whitespace-pre-line">{was}</span></span>
        {off ? <Copy text={was} /> : null}
      </>
    );
  }
  if (w.sent !== undefined) {
    return <span className={says + "text-success"}>Sent {clock(w.sent.at)}{to_go(w, had) ? ": " + said_of(w.sent) : ""}</span>;
  }
  return idle;
}

const useDrawn = create<Partial<Record<string, number>>>(() => ({}));

export function Answers({ mon, w, off, look, done }: { mon: string; w: Asking; off: boolean; look?: ReactNode; done?: ReactNode }): ReactNode {
  useEffect(() => {
    const add = (n: number) => useDrawn.setState((s) => ({ [mon]: (s[mon] ?? 0) + n }));
    add(1);
    return () => add(-1);
  }, [mon]);
  return is_check(w) ? <Verdict key={w.stamp} mon={mon} w={w} off={off} look={look} done={done} /> : <Replies key={w.stamp} mon={mon} w={w} off={off} />;
}

export function ItsAnswers({ mon, addon, wait }: { mon: string; addon: string; wait: string }): ReactNode {
  const now = useMonland((s) => s.team.find((m) => m.id === mon)?.waiting.find((w) => w.$ === "put" && w.addon === addon && w.key === wait));
  const had = useMarks((s) => s.kept[mon]?.marks[addon + "/" + wait]);
  const greeted = useMonland((s) => s.greeted);
  const [last, setLast] = useState<Asking>();
  const asked = now === undefined || !is_check(now) ? now : undefined;
  if (asked !== undefined && takes_answer(asked) && asked !== last) {
    setLast(asked);
  }
  const w = asked ?? last ?? (greeted ? had?.w : undefined);
  if (w === undefined || !takes_answer(w) || is_check(w)) {
    return null;
  }
  const off = asked === undefined;
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2 text-sm text-muted-foreground"><Status mon={mon} w={w} off={off} /></div>
      <Answers mon={mon} w={w} off={off} />
    </div>
  );
}

export function Bar({ mons, className }: { mons: string[]; className?: string }): ReactNode {
  const team = useMonland((s) => s.team);
  const kept = useMarks((s) => s.kept);
  useEffect(() => page_left, []);
  const all = team.filter((m) => mons.includes(m.id) && marked(m, kept[m.id]).length > 0);
  if (all.length === 0) {
    return null;
  }
  const n = all.reduce((sum, m) => sum + marked(m, kept[m.id]).length, 0);
  const bad = all.reduce((sum, m) => sum + m.waiting.filter((w) => takes_answer(w) && failed_of(w, kept[m.id]) !== undefined).length, 0);
  const says = n + (n === 1 ? " answer" : " answers") + (bad === 0 ? "" : bad === n ? " not sent" : ", " + bad + " not sent");
  return <Sends mons={all.map((m) => m.id)} says={says} bad={bad > 0} className={className} />;
}

export function MonBar({ mon, className }: { mon: string; className?: string }): ReactNode {
  const drawn = useDrawn((s) => s[mon] ?? 0) > 0;
  return <Bar mons={drawn ? [mon] : []} className={className} />;
}

function Sends({ mons, says, bad, className }: { mons: string[]; says: string; bad: boolean; className: string | undefined }): ReactNode {
  const at = useRef<HTMLElement>(null);
  const { awake, still } = useStill(at, "*");
  const busy = useMarks((s) => mons.some((mon) => s.going.includes(mon)));
  const press = (ev: MouseEvent) => ev.nativeEvent.isTrusted && still() && counts(ev.nativeEvent) && send(mons);
  return (
    <section ref={at} aria-label="Answers to send" className={cn("bar border-t border-border bg-background/70 px-5.5 py-3 text-base", className)}>
      <div className="mx-auto flex w-full max-w-(--line) items-center gap-3">
        <span role="status" className={cn("min-w-0 flex-1 font-medium", bad && "text-destructive")}>{says}</span>
        <Button className="h-11 px-5 data-disabled:opacity-50" data-press="send answers" disabled={busy || !awake} focusableWhenDisabled onClick={press}><ArrowUpIcon weight="bold" />{bad ? "Try again" : "Send"}</Button>
      </div>
    </section>
  );
}
