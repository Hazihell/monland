import { CaretRightIcon, HandPalmIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type FocusEvent, type ReactNode, type SyntheticEvent } from "react";
import type { Spec, TodoItem as Todo } from "../../protocol/app.ts";
import { spec_count, spec_waits, waits_say } from "../../lib/spec.ts";
import { Ask } from "./Ask.tsx";
import { STILL } from "./Back.tsx";
import { Blank } from "./Blank.tsx";
import { api, failure, posting } from "./api.ts";
import { Hint } from "./Hint.tsx";
import { SpecLine } from "./SpecLine.tsx";
import {
  Badge, Button, Checkbox, Collapsible, CollapsibleContent, CollapsibleTrigger, Dialog, DialogContent, DialogFooter, DialogTitle, Drawer, DrawerContent, DrawerFooter,
  DrawerTitle, Field, FieldGroup, FieldLabel, Input, InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, Item, ItemContent, ItemDescription, Textarea,
} from "./kit/kit.ts";
import { useMedia } from "./media.ts";
import { note, useMonland } from "./monland.ts";
import { Answers, ToChat, Words } from "./Waiting.tsx";

type Send = (args: Record<string, unknown>) => Promise<boolean>;

type Tick = { id: number; state: Exclude<Todo["state"], "waiting">; over: Todo[] | "sending" };

// a screen with no hover has no pointer to leave the list, though its
// browser may send a mouse's pointerleave all the same
const HOVER = matchMedia("(hover: hover)").matches;

export const ROOMY = matchMedia("(min-width: 40rem)");

const SAYS: Record<Todo["state"], string> = { open: "Open: ", doing: "Doing: ", waiting: "Waiting: ", done: "Done: " };

// a tick shows as soon as it is made, and holds while it is sent: a list
// that comes meanwhile doesn't take it back. The list a change answers with
// shows till the next one comes; one that came before the answer may be the
// newer of the two, so it stays, with the tick over it till the next
export function useTodo(server: Todo[], route: "/api/mons/:id/todo" | "/api/submons/:id/todo", id: string): [Todo[], Send] {
  const [ours, setOurs] = useState<{ base: Todo[]; items: Todo[] } | null>(null);
  const [ticks, setTicks] = useState<Tick[]>([]);
  const now = useRef(server);
  useEffect(() => {
    now.current = server;
  });
  const base = ours?.base === server ? ours.items : server;
  const on = ticks.filter((t) => t.over === "sending" || t.over === server);
  const all = on.length === 0 ? base : base.map((i) => {
    const t = on.findLast((x) => x.id === i.id);
    return t === undefined ? i : { ...i, state: t.state };
  });
  const send: Send = async (args) => {
    const one = args.action === "update" && Array.isArray(args.items) && args.items.length === 1 ? (args.items[0] as Partial<Tick>) : null;
    const tick: Tick | null = one?.id !== undefined && one.state !== undefined ? { id: one.id, state: one.state, over: "sending" } : null;
    if (tick !== null) {
      setTicks((t) => [...t, tick]);
    }
    const was = now.current;
    const got = await api(route, { id, init: posting(args) });
    const list = now.current;
    if (tick !== null) {
      setTicks((t) => [...t.filter((x) => x !== tick && (x.over === "sending" || x.over === list)), ...(got.ok && list !== was ? [{ ...tick, over: list }] : [])]);
    }
    if (!got.ok) {
      note(failure(got));
    }
    setOurs(got.ok && list === was ? { base: list, items: got.data.todo } : null);
    return got.ok;
  };
  return [all, send];
}

export function todo_left(items: Todo[]): number {
  return items.filter((i) => i.state !== "done").length;
}

type Shown = { list: number[]; fold: number[] };

function laid(items: Todo[]): Shown {
  const open = items.filter((i) => i.state !== "done");
  return {
    list: [...new Set(items.map((i) => i.topic))].flatMap((t) => open.filter((i) => i.topic === t).map((i) => i.id)),
    fold: items.filter((i) => i.state === "done").map((i) => i.id),
  };
}

function runs(items: Todo[]): Todo[][] {
  const out: Todo[][] = [];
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

type Draft = { id: number; text: string; topic: string };

export function draft_of(i: Todo): Draft {
  return { id: i.id, text: i.text, topic: i.topic ?? "" };
}

// in the tree for as long as the editor is, its way out too
function OnScreen(): null {
  useEffect(() => {
    useMonland.setState({ editing: true });
    return () => useMonland.setState({ editing: false });
  }, []);
  return null;
}

export function Edit({ open, draft, set, items, send, close, closed, removed }: { open: boolean; draft: Draft; set: (d: Draft) => void; items: Todo[]; send: Send; close: () => void; closed?: () => void; removed?: () => void }): ReactNode {
  const box = useRef<HTMLTextAreaElement>(null);
  const last = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const id = useId();
  const roomy = useMedia(ROOMY);
  const item = items.find((i) => i.id === draft.id);
  const save = async () => {
    if (draft.text.trim() === "") {
      return;
    }
    const same = item !== undefined && draft.text.trim() === item.text && draft.topic.trim() === (item.topic ?? "");
    if (same || (await send({ action: "update", items: [{ id: draft.id, text: draft.text, topic: draft.topic }] }))) {
      close();
    }
  };
  const remove = async () => {
    if (await send({ action: "remove", ids: [draft.id] })) {
      close();
      removed?.();
    }
  };
  const shown = { open, onOpenChange: (on: boolean) => on || close(), onOpenChangeComplete: (on: boolean) => on || closed?.() };
  useEffect(() => {
    if (!open) {
      last.current = null;
    }
  }, [open]);
  // the dialog and the drawer take each other's place as the window crosses
  // ROOMY, each with fields of its own: the one last typed in keeps its caret
  const focus = () => {
    const was = last.current;
    if (was === null) {
      return box.current;
    }
    const now = document.querySelector<HTMLInputElement>("#" + CSS.escape(was.id));
    now?.setSelectionRange(was.selectionStart, was.selectionEnd);
    return now;
  };
  const used = (ev: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => { last.current = ev.currentTarget; };
  const submit = (ev: SyntheticEvent) => { ev.preventDefault(); void save(); };
  const fields = (
    <>
      <OnScreen />
      <Field>
        <FieldLabel htmlFor={id + "text"}>Item</FieldLabel>
        <Textarea ref={box} id={id + "text"} className="min-h-11 py-2" value={draft.text} rows={1} maxLength={500} aria-label="The item" enterKeyHint="done" onFocus={used} onChange={(ev) => set({ ...draft, text: ev.target.value })} onKeyDown={(ev) => { if (ev.key === "Enter" && !ev.nativeEvent.isComposing) { ev.preventDefault(); ev.currentTarget.form?.requestSubmit(); } }} />
      </Field>
      <Field>
        <FieldLabel htmlFor={id + "topic"}>Topic</FieldLabel>
        <Input id={id + "topic"} className="h-11" value={draft.topic} maxLength={40} placeholder="None" aria-label="Its topic" onFocus={used} onChange={(ev) => set({ ...draft, topic: ev.target.value })} />
      </Field>
    </>
  );
  const trash = <Button variant="outline" size="icon-lg" className="me-auto" aria-label="Remove" onClick={item?.spec === undefined ? () => void remove() : undefined}><TrashIcon /></Button>;
  const buttons = (
    <>
      {item?.spec === undefined ? <Hint text="Remove">{trash}</Hint> : <Ask hint="Remove" title="Remove this item?" about="Its spec goes with it, its results and older versions too." verb="Remove" yes={() => void remove()}>{trash}</Ask>}
      <Button variant="outline" size="lg" onClick={close}>Cancel</Button>
      <Button type="submit" size="lg" disabled={draft.text.trim() === ""}>Save</Button>
    </>
  );
  return roomy ? (
    <Dialog {...shown}>
      <DialogContent showCloseButton={false} initialFocus={focus} className="max-h-[calc(100dvh-3rem)] overflow-y-auto">
        <DialogTitle className="sr-only">Edit the item</DialogTitle>
        <form className="grid gap-6" onSubmit={submit}>
          <FieldGroup className="gap-4">{fields}</FieldGroup>
          <DialogFooter>{buttons}</DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  ) : (
    <Drawer showSwipeHandle {...shown}>
      <DrawerContent initialFocus={focus}>
        <DrawerTitle className="sr-only">Edit the item</DrawerTitle>
        <form className="flex min-h-0 flex-col" onSubmit={submit}>
          <FieldGroup className="min-h-0 gap-4 overflow-y-auto p-4">{fields}</FieldGroup>
          <DrawerFooter className="flex-row pb-[max(1rem,env(safe-area-inset-bottom))]">{buttons}</DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>
  );
}

const TICK: Record<Todo["state"], string> = {
  open: "border-dim",
  doing: "border-act-ink before:size-2 before:animate-pulse before:rounded-full before:bg-act-ink",
  waiting: "border-act-ink bg-act/18",
  done: "",
};

const TEXT: Record<Todo["state"], string> = { open: "", doing: "font-semibold", waiting: "", done: "text-muted-foreground" };

export function Tick({ item, send }: { item: Todo; send: Send }): ReactNode {
  return (
    <label className="grid size-11 shrink-0 place-items-center *:col-start-1 *:row-start-1">
      <Checkbox className={cn("size-5 rounded-full border-2 bg-transparent data-checked:border-ok data-checked:bg-ok data-checked:text-background dark:data-checked:bg-ok", TICK[item.state])} checked={item.state === "done"} aria-label={SAYS[item.state] + item.text} onCheckedChange={(on) => void send({ action: "update", items: [{ id: item.id, state: on ? "done" : "open" }] })} />
      {item.state === "waiting" ? <HandPalmIcon weight="fill" className="pointer-events-none size-3.5 text-act-ink" /> : null}
    </label>
  );
}

export function paged(item: Todo): boolean {
  return item.spec !== undefined || item.files !== undefined;
}

function standing(spec: Spec, done: boolean): Pick<ComponentProps<typeof SpecLine>, "says" | "asks"> {
  const waits = spec_waits(spec);
  const says = waits === null || (done && waits.of === "change") ? spec_count(spec) + " done" : waits_say(waits);
  return { says, asks: done ? null : waits };
}

const LIT = "color-mix(in oklab, var(--act) 18%, transparent)";

function Row({ item, send, edit, topic, mon, met }: { item: Todo; send: Send; edit: () => void; topic: boolean; mon?: string; met?: () => void }): ReactNode {
  const done = item.state === "done";
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (met !== undefined) {
      row.current?.scrollIntoView({ block: "center" });
      row.current?.animate({ backgroundColor: [LIT, LIT, "transparent"] }, { duration: 2000, easing: STILL.matches ? "step-end" : "linear" });
      met();
    }
  }, [met]);
  return (
    <Item ref={row} size="xs" className="mx-1.5 w-auto items-start gap-0 py-0 ps-2.5 pe-4 text-base in-[.panel]:text-sm hover:bg-muted">
      <Tick item={item} send={send} />
      <ItemContent className={cn("relative block min-w-0 cursor-pointer py-2.5 ps-1.5 text-pretty wrap-anywhere", TEXT[item.state])} onClick={(ev) => ev.target instanceof Element && ev.target.closest("a, [role=button]") === null && edit()}>
        <span className={done ? "line-through decoration-muted-foreground/70" : undefined}><Words text={item.text} /></span>
        {topic && item.topic !== null ? <ItemDescription className="text-xs">{item.topic}</ItemDescription> : null}
        <Button variant="ghost" className="pointer-events-none absolute inset-y-1 start-0 -end-1.5 h-auto rounded-xl" aria-label={(paged(item) ? "Open: " : "Edit: ") + item.text} />
      </ItemContent>
      {mon === undefined ? null : <ToChat mon={mon} w={item} variant="ghost" className="my-0.5 ms-1.5" />}
      {mon === undefined || item.spec === undefined ? null : <div className="basis-full ps-12.5 pb-2.5"><SpecLine mon={mon} id={item.id} {...standing(item.spec, done)} /></div>}
      {mon === undefined || item.state !== "waiting" || item.options === undefined ? null : <div className="basis-full ps-12.5 pb-2.5"><Answers mon={mon} w={item} /></div>}
    </Item>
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
      <InputGroup className="h-11">
        <InputGroupInput value={text} maxLength={500} placeholder="Add an item" aria-label="Add an item" enterKeyHint="done" onChange={(ev) => setText(ev.target.value)} />
        <InputGroupAddon align="inline-end">
          <InputGroupButton type="submit" variant={blank ? "secondary" : "default"} size="icon-sm" aria-label="Add" disabled={blank}><PlusIcon weight="bold" /></InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}

export function TodoList({ items, send, mon, needs = false, named, met }: { items: Todo[]; send: Send; mon?: string; needs?: boolean; named?: number; met?: () => void }): ReactNode {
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
  const navigate = useNavigate();
  const open = (i: Todo) => {
    if (mon !== undefined && paged(i)) {
      return void navigate({ to: "/m/$mon/todo/$item", params: { mon, item: String(i.id) } });
    }
    setDraft(draft_of(i));
    setEditing(true);
  };
  // typing after a tap stays touch: a phone's on-screen keys send keydown too
  const how = useRef<"keys" | "mouse" | "touch">("mouse");
  const box = useRef<HTMLDivElement>(null);
  const refold = () => editing || setShown(laid(items));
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
            {run.map((i) => <Row key={i.id} item={i} send={send} edit={() => open(i)} topic={false} mon={mon} met={i.id === named ? met : undefined} />)}
          </div>
        ))}
        {fold.length === 0 ? null : (
          <Collapsible open={unfolded} onOpenChange={setUnfolded}>
            <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-1.5 ps-4 pe-5.5 text-sm text-muted-foreground">
              <span className="grid w-11 place-items-center"><CaretRightIcon size={13} weight="bold" className="transition-transform group-aria-expanded:rotate-90" /></span>
              Done<Badge variant="secondary" className="tabular-nums">{fold.length}</Badge>
            </CollapsibleTrigger>
            <CollapsibleContent>{fold.map((i) => <Row key={i.id} item={i} send={send} edit={() => open(i)} topic mon={mon} met={i.id === named ? met : undefined} />)}</CollapsibleContent>
          </Collapsible>
        )}
      </div>
      <Edit open={editing} draft={draft} set={setDraft} items={items} send={send} close={() => setEditing(false)} closed={() => HOVER && how.current === "mouse" && box.current?.matches(":hover") === false && refold()} />
    </>
  );
}
