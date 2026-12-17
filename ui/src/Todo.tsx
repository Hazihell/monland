import { CaretRightIcon, CheckIcon, HandPalmIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { text_of } from "../../Json.ts";
import * as Md from "../../Md.ts";
import type { Item } from "../../Todo.ts";
import * as View from "../../View.ts";
import { Spans } from "./Markdown.tsx";
import { note } from "./Montroop.ts";
import { useGone } from "./Pages.tsx";
import { Answers, ToChat } from "./Waiting.tsx";

type Send = (args: Record<string, unknown>) => Promise<boolean>;

type Tick = { id: number; state: Item["state"] };

// a screen with no hover has no pointer to leave the list, though its
// browser may send a mouse's pointerleave all the same
const HOVER = matchMedia("(hover: hover)").matches;

const SAYS: Record<Item["state"], string> = { open: "Open: ", doing: "Doing: ", waiting: "Waiting: ", done: "Done: " };

// a tick shows as soon as it is made, and holds while it is sent: a list
// that comes meanwhile doesn't take it back. The list a change answers with
// shows till the next one comes
export function useTodo(server: Item[], url: string): [Item[], Send] {
  const [ours, setOurs] = useState<{ base: Item[]; items: Item[] } | null>(null);
  const [ticks, setTicks] = useState<Tick[]>([]);
  const now = useRef(server);
  useEffect(() => {
    now.current = server;
  });
  const base = ours?.base === server ? ours.items : server;
  const all = ticks.length === 0 ? base : base.map((i) => {
    const t = ticks.findLast((x) => x.id === i.id);
    return t === undefined ? i : { ...i, state: t.state };
  });
  const send: Send = async (args) => {
    const one = args.action === "update" && Array.isArray(args.items) && args.items.length === 1 ? (args.items[0] as Partial<Item>) : null;
    const tick = one?.id !== undefined && one.state !== undefined ? { id: one.id, state: one.state } : null;
    if (tick !== null) {
      setTicks((t) => [...t, tick]);
    }
    const out = await View.post(url, args);
    if (tick !== null) {
      setTicks((t) => t.filter((x) => x !== tick));
    }
    if (out.ok !== true) {
      note(text_of(out.error, "Could not change the list."));
    }
    setOurs(out.ok === true ? { base: now.current, items: out.todo as Item[] } : null);
    return out.ok === true;
  };
  return [all, send];
}

export function todo_left(items: Item[]): number {
  return items.filter((i) => i.state !== "done").length;
}

type Shown = { list: number[]; fold: number[] };

function laid(items: Item[]): Shown {
  const open = items.filter((i) => i.state !== "done");
  return {
    list: [...new Set(items.map((i) => i.topic))].flatMap((t) => open.filter((i) => i.topic === t).map((i) => i.id)),
    fold: items.filter((i) => i.state === "done").map((i) => i.id),
  };
}

function runs(items: Item[]): Item[][] {
  const out: Item[][] = [];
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

function Sheet({ draft, set, items, send, close, leaving, gone }: { draft: Draft; set: (d: Draft) => void; items: Item[]; send: Send; close: () => void; leaving: boolean; gone: () => void }): ReactNode {
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => box.current?.showModal(), []);
  const shut = useCallback(() => {
    box.current?.close();
    gone();
  }, [gone]);
  useGone(box, leaving, shut);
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
    }
  };
  return (
    <dialog ref={box} className={"sheet todo-sheet" + (leaving ? " leaving" : "")} aria-label="Edit the item" onCancel={(ev) => { ev.preventDefault(); close(); }} onClick={(ev) => ev.target === ev.currentTarget && close()}>
      <form onSubmit={(ev) => { ev.preventDefault(); void save(); }}>
        <label>
          <span>Item</span>
          <textarea className="field" value={draft.text} rows={1} maxLength={500} aria-label="The item" enterKeyHint="done" onChange={(ev) => set({ ...draft, text: ev.target.value })} onKeyDown={(ev) => { if (ev.key === "Enter" && !ev.nativeEvent.isComposing) { ev.preventDefault(); ev.currentTarget.form?.requestSubmit(); } }} />
        </label>
        <label>
          <span>Topic</span>
          <input className="field" value={draft.topic} maxLength={40} placeholder="None" aria-label="Its topic" onChange={(ev) => set({ ...draft, topic: ev.target.value })} />
        </label>
        <footer>
          <button type="button" className="round" aria-label="Remove" title="Remove" onClick={() => void remove()}><TrashIcon size={18} /></button>
          <button type="button" className="pillbtn" onClick={close}>Cancel</button>
          <button type="submit" className="pillbtn go" disabled={draft.text.trim() === ""}>Save</button>
        </footer>
      </form>
    </dialog>
  );
}

function url_of(href: string): URL | null {
  try {
    return new URL(href);
  } catch {
    return null;
  }
}

function short_links(x: Md.Span[]): Md.Span[] {
  return x.map((s) => {
    const url = s.$ === "Link" && Md.spans_text(s.x) === s.k ? url_of(s.k) : null;
    if (s.$ !== "Link" || url === null || !url.protocol.startsWith("http")) {
      return s;
    }
    const steps = url.pathname.split("/").filter((p) => p !== "");
    return { ...s, x: [{ $: "Text", x: [url.host, ...(steps.length > 2 ? ["…", ...steps.slice(-2)] : steps)].join("/") }], t: s.k };
  });
}

function Row({ item, send, edit, topic, agent }: { item: Item; send: Send; edit: () => void; topic: boolean; agent?: string }): ReactNode {
  const done = item.state === "done";
  return (
    <div className={"todo " + item.state}>
      <button type="button" className="tick" aria-pressed={done} aria-label={SAYS[item.state] + item.text} onClick={() => void send({ action: "update", items: [{ id: item.id, state: done ? "open" : "done" }] })}>
        <i>{done ? <CheckIcon size={14} weight="bold" /> : item.state === "waiting" ? <HandPalmIcon size={12} weight="bold" /> : null}</i>
      </button>
      <div className="todo-text" onClick={(ev) => ev.target instanceof Element && ev.target.closest("a, [role=button]") === null && edit()}>
        <span><Spans x={short_links(Md.md_spans(item.text))} /></span>
        {topic && item.topic !== null ? <small>{item.topic}</small> : null}
        <button type="button" aria-label={"Edit: " + item.text} />
      </div>
      {agent === undefined ? null : <ToChat agent={agent} w={item} />}
      {agent === undefined || item.state !== "waiting" ? null : <Answers agent={agent} w={item} />}
    </div>
  );
}

function Add({ send }: { send: Send }): ReactNode {
  const [text, setText] = useState("");
  const add = async () => {
    if (text.trim() !== "" && (await send({ action: "add", items: [{ text }] }))) {
      setText("");
    }
  };
  return (
    <form className="todo-add" onSubmit={(ev) => { ev.preventDefault(); void add(); }}>
      <input className="field" value={text} maxLength={500} placeholder="Add an item" aria-label="Add an item" enterKeyHint="done" onChange={(ev) => setText(ev.target.value)} />
      <button type="submit" className="round go" aria-label="Add" disabled={text.trim() === ""}><PlusIcon size={18} weight="bold" /></button>
    </form>
  );
}

export function TodoList({ items, send, agent }: { items: Item[]; send: Send; agent?: string }): ReactNode {
  const [shown, setShown] = useState(() => laid(items));
  const [edit, setEdit] = useState<{ draft: Draft; leaving: boolean } | null>(null);
  const known = new Set([...shown.list, ...shown.fold]);
  const fresh = items.filter((i) => !known.has(i.id));
  if (fresh.length > 0) {
    setShown({ ...shown, list: [...shown.list, ...fresh.map((i) => i.id)] });
  }
  const by = new Map(items.map((i) => [i.id, i]));
  const list = shown.list.flatMap((id) => by.get(id) ?? []);
  const fold = shown.fold.flatMap((id) => by.get(id) ?? []);
  const open = (i: Item) => setEdit({ draft: { id: i.id, text: i.text, topic: i.topic ?? "" }, leaving: false });
  const close = useCallback(() => setEdit((e) => e && { ...e, leaving: true }), []);
  const gone = useCallback(() => setEdit(null), []);
  // typing after a tap stays touch: a phone's on-screen keys send keydown too
  const how = useRef<"keys" | "mouse" | "touch">("mouse");
  const refold = () => setShown(laid(items));
  return (
    <div
      className="todos"
      onKeyDown={() => how.current === "touch" || (how.current = "keys")}
      onPointerDown={(ev) => (how.current = ev.pointerType === "touch" ? "touch" : "mouse")}
      // a touch pointer fires pointerleave at every lifted finger
      onPointerLeave={(ev) => HOVER && ev.pointerType !== "touch" && !(how.current === "keys" && ev.currentTarget.contains(document.activeElement)) && refold()}
      onBlur={(ev) => how.current === "keys" && !ev.currentTarget.contains(ev.relatedTarget) && !ev.currentTarget.matches(":hover") && refold()}
    >
      <Add send={send} />
      {list.length === 0 ? <p className="empty">{fold.length === 0 ? "Nothing on it yet." : "All done."}</p> : null}
      {runs(list).map((run) => (
        <div key={run[0].id} role="group" aria-label={run[0].topic ?? "No topic"}>
          {run[0].topic === null ? null : <h3>{run[0].topic}</h3>}
          {run.map((i) => <Row key={i.id} item={i} send={send} edit={() => open(i)} topic={false} agent={agent} />)}
        </div>
      ))}
      {fold.length === 0 ? null : (
        <details className="todo-done">
          <summary><CaretRightIcon size={13} weight="bold" />Done<span className="count">{fold.length}</span></summary>
          {fold.map((i) => <Row key={i.id} item={i} send={send} edit={() => open(i)} topic agent={agent} />)}
        </details>
      )}
      {edit === null ? null : <Sheet draft={edit.draft} set={(draft) => setEdit({ draft, leaving: false })} items={items} send={send} close={close} leaving={edit.leaving} gone={gone} />}
    </div>
  );
}
