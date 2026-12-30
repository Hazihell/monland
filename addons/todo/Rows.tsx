import { Checkbox } from "@base-ui/react/checkbox";
import { Collapsible } from "@base-ui/react/collapsible";
import { cn } from "cn";
import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { near_since } from "./dates.ts";
import { draft_of, Edit, NO_DRAFT } from "./Edit.tsx";
import { AddForm } from "./Form.tsx";
import { Icon, ICONS } from "./icons.tsx";
import { spec_stand, type Shown, type State } from "./item.ts";
import { Badge, Blank, Button, Hint, No } from "./kit.tsx";
import { item_path, type Only } from "./lists.ts";
import type { Piece, Send } from "./shared.ts";
import { same_topic } from "./topics.ts";
import { WorkLine } from "./WorkPart.tsx";

type Monland = Piece["monland"];

const STILL = matchMedia("(prefers-reduced-motion: reduce)");

const SAYS: Record<State, string> = { open: "Open: ", doing: "Doing: ", waiting: "Waiting: ", check: "To check: ", done: "Done: " };

const TICK: Record<State, string> = {
  open: "border-dim",
  doing: "border-act-ink before:size-2 before:animate-pulse before:rounded-full before:bg-act-ink",
  waiting: "border-act-ink bg-primary/18",
  check: "border-dim",
  done: "",
};

const TEXT: Record<State, string> = { open: "", doing: "font-semibold", waiting: "", check: "", done: "text-muted-foreground" };

type Laid = { list: number[]; fold: number[] };

function laid(items: Shown[]): Laid {
  const open = items.filter((i) => i.state !== "done");
  return {
    list: items.map((i) => i.topic).filter((t, k, all) => all.findIndex((o) => same_topic(o, t)) === k).flatMap((t) => open.filter((i) => same_topic(i.topic, t)).map((i) => i.id)),
    fold: items.filter((i) => i.state === "done").map((i) => i.id),
  };
}

function runs(items: Shown[]): Shown[][] {
  const out: Shown[][] = [];
  for (const i of items) {
    const last = out.at(-1);
    if (last !== undefined && same_topic(last[0].topic, i.topic)) {
      last.push(i);
    } else {
      out.push([i]);
    }
  }
  return out;
}

export function said(i: Shown): { path: string; label: string; name: string } {
  return { path: "#" + i.id, label: i.text, name: "Todo " + i.id };
}

export function Tick({ item, send }: { item: Shown; send: Send }): ReactNode {
  return (
    <label className="grid size-11 shrink-0 place-items-center *:col-start-1 *:row-start-1">
      <Checkbox.Root className={cn("touch-target relative flex size-5 shrink-0 items-center justify-center rounded-full border-2 bg-transparent transition-shadow outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 data-checked:border-success data-checked:bg-success data-checked:text-background", TICK[item.state])} checked={item.state === "done"} aria-label={SAYS[item.state] + item.text} onCheckedChange={(on) => void send({ action: "update", items: [{ id: item.id, state: on ? "done" : "open" }] })}>
        <Checkbox.Indicator className="grid place-content-center text-current"><Icon d={ICONS.CHECK} className="size-3.5" /></Checkbox.Indicator>
      </Checkbox.Root>
      {item.state === "waiting" ? <Icon d={ICONS.HAND} className="pointer-events-none size-3.5 text-act-ink" /> : item.state === "check" ? <Icon d={ICONS.EYE} className="pointer-events-none size-3 text-muted-foreground" /> : null}
    </label>
  );
}

export function DoneMark(): ReactNode {
  return <span className="grid size-11 shrink-0 place-items-center"><span className="grid size-5 place-items-center rounded-full bg-success text-background"><Icon d={ICONS.CHECK} className="size-3.5" /></span></span>;
}

export function OpenMark(): ReactNode {
  return <span className="grid size-11 shrink-0 place-items-center"><span className={cn("size-5 rounded-full border-2", TICK.open)} /></span>;
}

export function StateMark({ state }: { state: State }): ReactNode {
  return <span className={cn("flex size-4.5 shrink-0 items-center justify-center rounded-full border-2", state === "done" ? "border-success bg-success text-background" : TICK[state], state === "doing" && "before:size-1.5")}>{state === "done" ? <Icon d={ICONS.CHECK} className="size-3" /> : state === "waiting" ? <Icon d={ICONS.HAND} className="size-3 text-act-ink" /> : state === "check" ? <Icon d={ICONS.EYE} className="size-2.5 text-muted-foreground" /> : null}</span>;
}

// lies over a whole row and opens it
export const OVER = "absolute inset-0 rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/30";

export function ToChat({ monland, item, variant, className }: { monland: Monland; item: Shown; variant: "ghost" | "outline"; className?: string }): ReactNode {
  return <Hint text="Add to chat"><Button variant={variant} size="icon-lg" className={cn("text-muted-foreground", className)} aria-label="Add to chat" onClick={() => monland.add(said(item))}><Icon d={ICONS.CHAT} className="size-5" /></Button></Hint>;
}

const LIT = "color-mix(in oklab, var(--act) 18%, transparent)";

type Whose = { monland: Monland; send: Send; submon: boolean };

function Row({ monland, send, submon, item, on, over, open, topic, met }: Whose & { item: Shown; on: boolean; over: boolean; open: () => void; topic: boolean; met?: () => void }): ReactNode {
  const done = item.state === "done";
  const stand = item.less !== undefined ? item.less.stand : item.spec === undefined ? null : spec_stand(item.spec, done);
  const ask = item.ask ?? (stand === null || stand.asks === null ? undefined : stand.asks === "line" ? "Spec to approve, " + stand.says : "Spec, " + stand.says);
  const row = useRef<HTMLDivElement>(null);
  // stays as it is answered, so no row moves
  const [asked, setAsked] = useState(ask);
  if (ask !== undefined && ask !== asked) {
    setAsked(ask);
  }
  // nor as it goes on or is marked done
  const [stood, setStood] = useState(item);
  if (!done && item !== stood) {
    setStood(item);
  }
  useLayoutEffect(() => {
    if (met !== undefined) {
      row.current?.scrollIntoView({ block: "center" });
      row.current?.animate({ backgroundColor: [LIT, LIT, "transparent"] }, { duration: 2000, easing: STILL.matches ? "step-end" : "linear" });
      met();
    }
  }, [met]);
  return (
    <div ref={row} data-slot="item" aria-current={on || undefined} className={cn("mx-1.5 flex flex-wrap items-start rounded-2xl border border-transparent ps-2.5 pe-4 text-base transition-colors duration-100 in-[.panel]:text-sm hover:bg-muted", on && "bg-muted")}>
      <Tick item={item} send={send} />
      <div className={cn("relative block min-w-0 flex-1 cursor-pointer py-2.5 ps-1.5 text-pretty wrap-anywhere", TEXT[item.state])} onClick={(ev) => ev.target instanceof Element && ev.target.closest("a, [role=button]") === null && open()}>
        <span className={done || over ? "line-through decoration-muted-foreground/70" : undefined}><monland.Markdown line text={item.text} /></span>{submon ? null : <No id={item.id} />}
        {asked === undefined ? null : <p className={cn("mt-0.5 font-normal", ask === undefined ? "text-muted-foreground" : "text-act-ink")}><monland.Markdown line text={asked} /></p>}
        {asked !== undefined || stood.state !== "doing" || stood.work === undefined ? null : <div className="mt-0.5 flex items-center gap-1.5 text-sm font-normal text-muted-foreground tabular-nums"><WorkLine monland={monland} work={stood.work} /></div>}
        {asked !== undefined || stood.state !== "check" || stood.since === undefined ? null : <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">Since {near_since(stood.since)}</p>}
        {topic && item.topic !== null ? <p className="text-left text-xs font-normal text-muted-foreground">{item.topic}</p> : null}
        <Button variant="ghost" className="pointer-events-none absolute inset-y-1 start-0 -end-1.5 h-auto rounded-xl" aria-label={(submon ? "Edit: " : "Open: ") + item.text} />
      </div>
      {submon ? null : <ToChat monland={monland} item={item} variant="ghost" className="my-0.5 ms-1.5" />}
      {submon ? null : <div className="basis-full ps-12.5 pb-2.5 empty:hidden"><monland.Answers wait={String(item.id)} /></div>}
    </div>
  );
}

function Add({ send }: { send: Send }): ReactNode {
  const [text, setText] = useState("");
  const blank = text.trim() === "";
  const add = async () => {
    if (!blank && (await send({ action: "add", items: [{ text }] }))) {
      setText((now) => (now === text ? "" : now));
    }
  };
  return (
    <form className="px-5.5 pt-1 pb-1.5 in-[.offline]:opacity-45" onSubmit={(ev) => { ev.preventDefault(); void add(); }}>
      <div className="flex h-11 w-full min-w-0 items-center rounded-4xl border border-border bg-input/50 transition-[color,box-shadow,background-color] has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-ring/30">
        <input className="h-9 w-full min-w-0 flex-1 bg-transparent py-1 ps-3 pe-1.5 text-base outline-none placeholder:text-muted-foreground" value={text} maxLength={500} placeholder="Add a task" aria-label="Add a task" enterKeyHint="done" onChange={(ev) => setText(ev.target.value)} />
        <div className="flex items-center pe-2 text-sm"><Button type="submit" variant={blank ? "secondary" : "default"} size="icon-sm" aria-label="Add" disabled={blank}><Icon d={ICONS.PLUS} /></Button></div>
      </div>
    </form>
  );
}

function HistoryRow({ monland, many }: { monland: Monland; many: number }): ReactNode {
  return (
    <div className="relative mx-1.5 mt-3 flex min-h-12 items-center rounded-2xl ps-2.5 pe-4 font-medium transition-colors duration-100 hover:bg-muted">
      <span className="grid w-11 place-items-center text-muted-foreground"><Icon d={ICONS.CLOCK} className="size-5" /></span>
      <span className="flex-1 ps-1.5">History</span>
      <span className="text-sm font-normal text-muted-foreground tabular-nums">{many}</span>
      <Icon d={ICONS.CARET} className="ms-2 text-dim" />
      <button type="button" className={OVER} aria-label={"History, " + many + " done"} onClick={() => monland.go("/history")} />
    </div>
  );
}

// past: how many are done, of a mon's list: those have a page of their own
export const Rows = memo(function Rows({ monland, items, send, submon = false, only = null, list: from = "", on, past, named, met }: Pick<Whose, "monland" | "send"> & { items: Shown[]; submon?: boolean; only?: Only; list?: string; on?: number | null; past?: number; named?: number; met?: () => void }): ReactNode {
  const mine = only === null ? items : items.filter((i) => i.state === only);
  const [shown, setShown] = useState(() => laid(mine));
  const [seen, setSeen] = useState({ items, by: new Map(items.map((i) => [i.id, i])) });
  const [dropped, setDropped] = useState<number[]>([]);
  const [draft, setDraft] = useState(NO_DRAFT);
  const [editing, setEditing] = useState(false);
  const known = new Set([...shown.list, ...shown.fold]);
  const fresh = mine.filter((i) => !known.has(i.id) && (submon || i.state !== "done"));
  if (fresh.length > 0) {
    setShown({ ...shown, list: [...shown.list, ...fresh.map((i) => i.id)] });
  }
  if (seen.items !== items) {
    setSeen({ items, by: new Map([...seen.by, ...items.map((i) => [i.id, i] as const)]) });
  }
  const here = new Map(items.map((i) => [i.id, i]));
  const over = (i: Shown) => !here.has(i.id) || (only !== null && i.state !== only);
  const at = (ids: number[]) => ids.flatMap((id) => here.get(id) ?? (dropped.includes(id) ? [] : seen.by.get(id) ?? []));
  const [list, fold] = [at(shown.list), at(shown.fold)];
  const removes: Send = async (args) => {
    const ok = await send(args);
    if (ok && args.action === "remove") {
      setDropped((was) => [...was, ...args.ids]);
    }
    return ok;
  };
  const open = (i: Shown) => {
    if (!here.has(i.id)) {
      return;
    }
    if (!submon) {
      return monland.go(item_path(i.id, from));
    }
    setDraft(draft_of(i));
    setEditing(true);
  };
  const row = (i: Shown, topic: boolean) => <Row key={i.id} monland={monland} send={send} submon={submon} item={i} on={on === i.id} over={over(i)} open={() => open(i)} topic={topic} met={i.id === named ? met : undefined} />;
  return (
    <>
      {only !== null ? null : submon ? <Add send={send} /> : <AddForm monland={monland} send={send} />}
      {list.length > 0 || only !== null ? null : <Blank>{fold.length === 0 && (past ?? 0) === 0 ? "Nothing on it yet." : "All done."}</Blank>}
      {runs(list).map((run) => (
        <div key={run[0].id} role="group" aria-label={run[0].topic ?? "No topic"}>
          {run[0].topic === null ? null : <h3 className="px-5.5 pt-3 font-sans text-sm font-semibold text-muted-foreground">{run[0].topic}</h3>}
          {run.map((i) => row(i, false))}
        </div>
      ))}
      {!submon || fold.length === 0 ? null : (
        <Collapsible.Root>
          <Collapsible.Trigger className="group flex min-h-11 w-full items-center gap-1.5 ps-4 pe-5.5 text-sm text-muted-foreground">
            <span className="grid w-11 place-items-center"><Icon d={ICONS.CARET_BOLD} className="size-[13px] transition-transform group-aria-expanded:rotate-90" /></span>
            Done<Badge>{fold.length}</Badge>
          </Collapsible.Trigger>
          <Collapsible.Panel>{fold.map((i) => row(i, true))}</Collapsible.Panel>
        </Collapsible.Root>
      )}
      {only !== null || past === undefined || past === 0 ? null : <HistoryRow monland={monland} many={past} />}
      {submon ? <Edit open={editing} draft={draft} set={setDraft} send={removes} close={() => setEditing(false)} /> : null}
    </>
  );
});
