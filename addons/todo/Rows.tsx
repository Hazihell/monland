import { Checkbox } from "@base-ui/react/checkbox";
import { Collapsible } from "@base-ui/react/collapsible";
import { cn } from "cn";
import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { draft_of, Edit, type Draft } from "./Edit.tsx";
import { Icon, ICONS } from "./icons.tsx";
import { spec_stand, type Item, type Shown, type Stand, type State } from "./item.ts";
import { Badge, Blank, Button, button, Hint } from "./kit.tsx";
import type { Piece, Send } from "./shared.ts";

type Monland = Piece["monland"];

// a screen with no hover has no pointer to leave the list, though its
// browser may send a mouse's pointerleave all the same
const HOVER = matchMedia("(hover: hover)").matches;

const STILL = matchMedia("(prefers-reduced-motion: reduce)");

const SAYS: Record<State, string> = { open: "Open: ", doing: "Doing: ", waiting: "Waiting: ", done: "Done: " };

const TICK: Record<State, string> = {
  open: "border-dim",
  doing: "border-act-ink before:size-2 before:animate-pulse before:rounded-full before:bg-act-ink",
  waiting: "border-act-ink bg-primary/18",
  done: "",
};

const TEXT: Record<State, string> = { open: "", doing: "font-semibold", waiting: "", done: "text-muted-foreground" };

type Laid = { list: number[]; fold: number[] };

function laid(items: Shown[]): Laid {
  const open = items.filter((i) => i.state !== "done");
  return {
    list: [...new Set(items.map((i) => i.topic))].flatMap((t) => open.filter((i) => i.topic === t).map((i) => i.id)),
    fold: items.filter((i) => i.state === "done").map((i) => i.id),
  };
}

function runs(items: Shown[]): Shown[][] {
  const out: Shown[][] = [];
  for (const i of items) {
    const last = out.at(-1);
    if (last !== undefined && last[0].topic === i.topic) {
      last.push(i);
    } else {
      out.push([i]);
    }
  }
  return out;
}

export function paged(i: Shown): boolean {
  return i.spec !== undefined || i.files !== undefined || i.less !== undefined;
}

export function said(i: Item): { path: string; label: string; name: string } {
  return { path: "#" + i.id, label: i.text, name: "Todo " + i.id };
}

export function Tick({ item, send }: { item: Shown; send: Send }): ReactNode {
  return (
    <label className="grid size-11 shrink-0 place-items-center *:col-start-1 *:row-start-1">
      <Checkbox.Root className={cn("touch-target relative flex size-5 shrink-0 items-center justify-center rounded-full border-2 bg-transparent transition-shadow outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 data-checked:border-success data-checked:bg-success data-checked:text-background", TICK[item.state])} checked={item.state === "done"} aria-label={SAYS[item.state] + item.text} onCheckedChange={(on) => void send({ action: "update", items: [{ id: item.id, state: on ? "done" : "open" }] })}>
        <Checkbox.Indicator className="grid place-content-center text-current"><Icon d={ICONS.CHECK} className="size-3.5" /></Checkbox.Indicator>
      </Checkbox.Root>
      {item.state === "waiting" ? <Icon d={ICONS.HAND} className="pointer-events-none size-3.5 text-act-ink" /> : null}
    </label>
  );
}

export function ToChat({ monland, item, variant, className }: { monland: Monland; item: Item; variant: "ghost" | "outline"; className?: string }): ReactNode {
  return <Hint text="Add to chat"><Button variant={variant} size="icon-lg" className={cn("text-muted-foreground", className)} aria-label="Add to chat" onClick={() => monland.add(said(item))}><Icon d={ICONS.CHAT} className="size-5" /></Button></Hint>;
}

function Answers({ monland, item, options }: { monland: Monland; item: Item; options: string[] }): ReactNode {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Answers">
      {options.map((o, k) => <Button key={k} variant="outline" className="h-auto min-h-9 max-w-full py-1 text-left whitespace-normal text-act-ink wrap-anywhere" onClick={() => monland.add({ ...said(item), answer: o })}>{o}</Button>)}
    </div>
  );
}

function Stands({ monland, id, says, asks }: { monland: Monland; id: number } & Stand): ReactNode {
  const to = "/" + id;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
      <span className={cn("flex items-center gap-1.5 tabular-nums", asks === null ? "text-muted-foreground" : "font-semibold text-act-ink")}><Icon d={asks === null ? ICONS.CHECKS : ICONS.CHECKS_BOLD} className="size-4.5" />Spec, {says}</span>
      {asks === null ? null : <a href={"/m/" + monland.mon.id + "/todo" + to} className={button({ size: "lg" })} onClick={(ev) => { if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey) { ev.preventDefault(); monland.go(to); } }}>{asks === "line" ? "Read and approve" : "Read and answer"}<Icon d={ICONS.CARET_BOLD} /></a>}
    </div>
  );
}

const LIT = "color-mix(in oklab, var(--act) 18%, transparent)";

type Whose = { monland: Monland; send: Send; submon: boolean };

function Row({ monland, send, submon, item, edit, topic, met }: Whose & { item: Shown; edit: () => void; topic: boolean; met?: () => void }): ReactNode {
  const done = item.state === "done";
  const stand = item.less === undefined ? item.spec === undefined ? null : spec_stand(item.spec, done) : item.less.stand;
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (met !== undefined) {
      row.current?.scrollIntoView({ block: "center" });
      row.current?.animate({ backgroundColor: [LIT, LIT, "transparent"] }, { duration: 2000, easing: STILL.matches ? "step-end" : "linear" });
      met();
    }
  }, [met]);
  return (
    <div ref={row} data-slot="item" className="mx-1.5 flex flex-wrap items-start rounded-2xl border border-transparent ps-2.5 pe-4 text-base transition-colors duration-100 in-[.panel]:text-sm hover:bg-muted">
      <Tick item={item} send={send} />
      <div className={cn("relative block min-w-0 flex-1 cursor-pointer py-2.5 ps-1.5 text-pretty wrap-anywhere", TEXT[item.state])} onClick={(ev) => ev.target instanceof Element && ev.target.closest("a, [role=button]") === null && edit()}>
        <span className={done ? "line-through decoration-muted-foreground/70" : undefined}><monland.Markdown line text={item.text} /></span>
        {topic && item.topic !== null ? <p className="line-clamp-2 text-left text-xs font-normal text-muted-foreground">{item.topic}</p> : null}
        <Button variant="ghost" className="pointer-events-none absolute inset-y-1 start-0 -end-1.5 h-auto rounded-xl" aria-label={(paged(item) ? "Open: " : "Edit: ") + item.text} />
      </div>
      {submon ? null : <ToChat monland={monland} item={item} variant="ghost" className="my-0.5 ms-1.5" />}
      {submon || stand === null ? null : <div className="basis-full ps-12.5 pb-2.5"><Stands monland={monland} id={item.id} {...stand} /></div>}
      {submon || item.state !== "waiting" || item.options === undefined ? null : <div className="basis-full ps-12.5 pb-2.5"><Answers monland={monland} item={item} options={item.options} /></div>}
    </div>
  );
}

function Add({ send }: { send: Send }): ReactNode {
  const [text, setText] = useState("");
  const blank = text.trim() === "";
  const add = async () => {
    if (!blank && (await send({ action: "add", items: [{ text }] }))) {
      setText("");
    }
  };
  return (
    <form className="px-5.5 pt-1 pb-1.5 in-[.offline]:opacity-45" onSubmit={(ev) => { ev.preventDefault(); void add(); }}>
      <div className="flex h-11 w-full min-w-0 items-center rounded-4xl border border-border bg-input/50 transition-[color,box-shadow,background-color] has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-ring/30">
        <input className="h-9 w-full min-w-0 flex-1 bg-transparent py-1 ps-3 pe-1.5 text-base outline-none placeholder:text-muted-foreground" value={text} maxLength={500} placeholder="Add an item" aria-label="Add an item" enterKeyHint="done" onChange={(ev) => setText(ev.target.value)} />
        <div className="flex items-center pe-2 text-sm"><Button type="submit" variant={blank ? "secondary" : "default"} size="icon-sm" aria-label="Add" disabled={blank}><Icon d={ICONS.PLUS} /></Button></div>
      </div>
    </form>
  );
}

export const Rows = memo(function Rows({ monland, items, send, submon = false, needs = false, named, met }: Omit<Whose, "submon"> & { items: Shown[]; submon?: boolean; needs?: boolean; named?: number; met?: () => void }): ReactNode {
  const [shown, setShown] = useState(() => laid(items));
  const [draft, setDraft] = useState<Draft>({ id: 0, text: "", topic: "" });
  const [editing, setEditing] = useState(false);
  const [unfolded, setUnfolded] = useState(false);
  const known = new Set([...shown.list, ...shown.fold]);
  const fresh = items.filter((i) => !known.has(i.id));
  if (fresh.length > 0) {
    setShown({ ...shown, list: [...shown.list, ...fresh.map((i) => i.id)] });
  }
  const by = new Map(items.map((i) => [i.id, i]));
  const at = needs ? laid(items.filter((i) => i.state === "waiting")) : shown;
  const list = at.list.flatMap((id) => by.get(id) ?? []);
  const fold = at.fold.flatMap((id) => by.get(id) ?? []);
  if (!unfolded && fold.some((i) => i.id === named)) {
    setUnfolded(true);
  }
  const open = (i: Shown) => {
    if (!submon && paged(i)) {
      return monland.go("/" + i.id);
    }
    setDraft(draft_of(i));
    setEditing(true);
  };
  // typing after a tap stays touch: a phone's on-screen keys send keydown too
  const how = useRef<"keys" | "mouse" | "touch">("mouse");
  const box = useRef<HTMLDivElement>(null);
  const refold = () => editing || setShown(laid(items));
  const row = (i: Shown, topic: boolean) => <Row key={i.id} monland={monland} send={send} submon={submon} item={i} edit={() => open(i)} topic={topic} met={i.id === named ? met : undefined} />;
  return (
    <>
      <div
        ref={box}
        onKeyDown={() => how.current === "touch" || (how.current = "keys")}
        onPointerDown={(ev) => (how.current = ev.pointerType === "touch" ? "touch" : "mouse")}
        // a touch pointer fires pointerleave at every lifted finger
        onPointerLeave={(ev) => HOVER && ev.pointerType !== "touch" && !(how.current === "keys" && ev.currentTarget.contains(document.activeElement)) && refold()}
        onBlur={(ev) => how.current === "keys" && !ev.currentTarget.contains(ev.relatedTarget) && !ev.currentTarget.matches(":hover") && refold()}
      >
        {needs ? null : <Add send={send} />}
        {list.length === 0 && !needs ? <Blank>{fold.length === 0 ? "Nothing on it yet." : "All done."}</Blank> : null}
        {runs(list).map((run) => (
          <div key={run[0].id} role="group" aria-label={run[0].topic ?? "No topic"}>
            {run[0].topic === null ? null : <h3 className="px-5.5 pt-3 font-sans text-sm font-semibold text-muted-foreground">{run[0].topic}</h3>}
            {run.map((i) => row(i, false))}
          </div>
        ))}
        {fold.length === 0 ? null : (
          <Collapsible.Root open={unfolded} onOpenChange={setUnfolded}>
            <Collapsible.Trigger className="group flex min-h-11 w-full items-center gap-1.5 ps-4 pe-5.5 text-sm text-muted-foreground">
              <span className="grid w-11 place-items-center"><Icon d={ICONS.CARET_BOLD} className="size-[13px] transition-transform group-aria-expanded:rotate-90" /></span>
              Done<Badge>{fold.length}</Badge>
            </Collapsible.Trigger>
            <Collapsible.Panel>{fold.map((i) => row(i, true))}</Collapsible.Panel>
          </Collapsible.Root>
        )}
      </div>
      <Edit open={editing} draft={draft} set={setDraft} items={items} send={send} close={() => setEditing(false)} closed={() => HOVER && how.current === "mouse" && box.current?.matches(":hover") === false && refold()} />
    </>
  );
});
