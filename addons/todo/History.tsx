import { cn } from "cn";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { before, clock, near_day } from "./dates.ts";
import { closed_at, lit, looked_at, terms_of, type Looked, type Page, type Past } from "./history.ts";
import { Icon, ICONS } from "./icons.tsx";
import { closed_why } from "./item.ts";
import { Blank, Button, No } from "./kit.tsx";
import { history_path, item_of, item_path, search_in } from "./lists.ts";
import { DoneMark, OpenMark, OVER } from "./Rows.tsx";
import { done_in, why, type Piece } from "./shared.ts";
import { shared_state } from "./state.ts";

type Got = Page & { mon: string; words: string };

const TYPING = 150;
const PAGE = 50;

// kept for the way back to it from a task's page
const LAST = shared_state<{ got: Got | null }>({ got: null });

export function history_drop(id: number): void {
  const { got } = LAST.now();
  LAST.share({ got: got === null ? null : { ...got, tasks: got.tasks.filter((t) => t.id !== id) } });
}

function by_day(tasks: Past[]): Array<{ day: string; tasks: Past[] }> {
  const out: Array<{ day: string; tasks: Past[] }> = [];
  for (const task of tasks) {
    const day = "at" in task.closed ? near_day(task.closed.at) : before(task.closed.before).replace("b", "B");
    const last = out.at(-1);
    last?.day === day ? last.tasks.push(task) : out.push({ day, tasks: [task] });
  }
  return out;
}

const who = (closed: Past["closed"], mon: string) => ("at" in closed ? (closed.by === "user" ? "You" : "Closed by " + mon) + ", " + clock(closed.at) : null);

async function ask(monland: Piece["monland"], search: string, most: number, more: { after?: { at: number; id: number }; seen?: number[] } = {}): Promise<Looked> {
  const got: unknown = JSON.parse(await monland.call("history", { search, most, ...more }));
  return got as Looked;
}

export function History({ piece }: { piece: Piece }): ReactNode {
  const { monland, state, path, open } = piece;
  const [search, setSearch] = useState(() => search_in(path));
  const box = useRef<HTMLInputElement>(null);
  const mon = monland.mon.id;
  const words = terms_of(search).join(" ");
  const last = LAST.use().got;
  const got = last?.mon === mon ? last : null;
  const [busy, setBusy] = useState(false);
  const [older, setOlder] = useState(0);
  // the words whose rows are looked at, which then keep their places
  const seen = useRef<string | null>(null);
  const many = done_in(state);
  useEffect(() => {
    let left = false;
    const timer = setTimeout(() => {
      const was = LAST.now().got;
      const rows = was?.mon === mon && was.words === words ? was.tasks : [];
      ask(monland, words, Math.max(rows.length, PAGE), { seen: rows.map((t) => t.id) }).then((next) => {
        if (!left) {
          const at = LAST.now().got;
          LAST.share({ got: { mon, words, ...(at !== null && seen.current === words && at.words === words ? looked_at(at, next) : { tasks: next.tasks, more: next.more }) } });
          seen.current = words;
        }
      }, (err: unknown) => left || monland.note(why(err)));
    }, seen.current === null || seen.current === words ? 0 : TYPING);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  // older ones may have changed while they were on their way
  }, [mon, words, monland, state, older]);
  const more = async () => {
    if (got === null || busy) {
      return;
    }
    setBusy(true);
    try {
      const last = got.tasks.at(-1);
      const next = await ask(monland, got.words, PAGE, last === undefined ? {} : { after: { at: closed_at(last), id: last.id } });
      const at = LAST.now().got;
      at?.mon === got.mon && at.words === got.words && LAST.share({ got: { ...at, more: next.more, tasks: [...at.tasks, ...next.tasks.filter((t) => !at.tasks.some((was) => was.id === t.id))] } });
      setOlder((n) => n + 1);
    } catch (err) {
      monland.note(why(err));
    }
    setBusy(false);
  };
  const look = (to: string) => {
    setSearch(to);
    monland.go(history_path(to), { replace: true });
  };
  const at = open === undefined ? null : item_of(open);
  return (
    <div className="-mx-5.5 -mt-1">
      <search className="block px-5.5 pt-1 pb-1.5">
        <div className="flex h-11 items-center gap-2 rounded-4xl border border-border bg-input/50 ps-3.5 pe-1.5 transition-[color,box-shadow,background-color] has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-ring/30">
          <Icon d={ICONS.GLASS} className="size-5 text-muted-foreground" />
          <input ref={box} className="h-9 w-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground" value={search} maxLength={200} placeholder={"Search " + many + " done task" + (many === 1 ? "" : "s")} aria-label="Search the done tasks" enterKeyHint="search" autoComplete="off" onChange={(ev) => look(ev.target.value)} />
          {search === "" ? null : <Button variant="ghost" size="icon-sm" aria-label="Clear" onClick={() => { look(""); box.current?.focus(); }}><Icon d={ICONS.X} /></Button>}
        </div>
      </search>
      {got === null ? null : got.tasks.length === 0 ? <Blank>{got.words === "" ? "Nothing is done yet." : "No done task has that."}</Blank> : by_day(got.tasks).map(({ day, tasks }) => (
        <section key={day} aria-label={day}>
          <h2 className="px-5.5 pt-3 font-sans text-sm font-semibold text-muted-foreground">{day}</h2>
          {tasks.map(({ id, text, found, closed, open: again }) => {
            const by = again === true ? null : who(closed, monland.mon.name);
            return (
              <div key={id} className={cn("relative mx-1.5 flex items-start rounded-2xl ps-2.5 pe-4 transition-colors duration-100 hover:bg-muted", at === id && "bg-muted")}>
                {again === true ? <OpenMark /> : <DoneMark />}
                <div className="min-w-0 flex-1 py-2.5 ps-1.5 text-pretty wrap-anywhere">
                  <p><monland.Markdown line text={text} /><No id={id} /></p>
                  {found === undefined ? null : <p className="mt-0.5 text-sm">{found.place}: {lit(found.text, terms_of(got.words)).map((part, k) => (part.hit ? <mark key={k} className="rounded-sm bg-act/22 px-0.5 text-foreground">{part.text}</mark> : part.text))}</p>}
                  {found !== undefined || closed_why(closed) === undefined ? null : <p className="mt-0.5 text-sm text-pretty">Nothing to check: {closed_why(closed)}</p>}
                  {by === null ? null : <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">{by}</p>}
                </div>
                <Icon d={ICONS.CARET} className="mt-3.5 text-dim" />
                <button type="button" className={OVER} aria-label={"Open: " + text} aria-current={at === id} onClick={() => monland.go(item_path(id, path))} />
              </div>
            );
          })}
        </section>
      ))}
      {got?.more === true ? <div className="px-5.5 pt-3"><Button variant="outline" className="h-11 w-full" disabled={busy} focusableWhenDisabled onClick={() => void more()}>Show older ones</Button></div> : null}
    </div>
  );
}
