import { useEffect, useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import { cn } from "cn";
import { useDraft } from "./draft.ts";
import { history_drop } from "./History.tsx";
import { Icon, ICONS } from "./icons.tsx";
import type { Shown } from "./item.ts";
import { Blank, Button, Hint, Input, Sure, Textarea } from "./kit.tsx";
import { one_line } from "./line.ts";
import { item_path } from "./lists.ts";
import { why, type Piece, type Send } from "./shared.ts";
import { is_title } from "./title.ts";
import { offered, same_topic, type Topic } from "./topics.ts";
import { is_same, NOTHING, rewritten, typed_over, typed_since, words_of, type Meanwhile, type Saved, type Words } from "./written.ts";

type Monland = Piece["monland"];

const NOTE = 3000;
const TOPIC = 40;

function useTopics(monland: Monland, open: boolean): Topic[] {
  const [topics, setTopics] = useState<Topic[]>([]);
  useEffect(() => {
    let left = false;
    open && monland.call("topics").then((text) => {
      const got: unknown = JSON.parse(text);
      left || setTopics(got as Topic[]);
    }, () => {});
    return () => {
      left = true;
    };
  }, [monland, open]);
  return topics;
}

function Part({ id, label, children }: { id: string; label: string; children: ReactNode }): ReactNode {
  return <div className="grid gap-1.5"><label htmlFor={id} className="w-fit text-sm font-medium text-muted-foreground">{label}</label>{children}</div>;
}

const CHIP = "h-auto min-h-9 max-w-full py-1 text-sm whitespace-normal wrap-anywhere pointer-coarse:min-h-11";

function Topics({ typed, topics, over, pick }: { typed: string; topics: Topic[]; over: boolean; pick: (name: string) => void }): ReactNode {
  const { shown, fresh } = offered(typed, topics);
  const [made, setMade] = useState<string | null>(typed);
  const makes = (name: string | null) => {
    setMade(name);
    pick(name ?? "");
  };
  const chip = (on: boolean) => ({ variant: "outline", "aria-pressed": on, className: cn(CHIP, on && "border-foreground bg-muted dark:border-foreground") }) as const;
  return over || (shown.length === 0 && fresh === null) ? null : (
    <div role="group" aria-label="Topics" className="mt-1 flex flex-wrap gap-2">
      {shown.map((name) => {
        const on = same_topic(name, typed);
        return <Button key={name} {...chip(on)} onClick={() => pick(on ? "" : name)}>{name}</Button>;
      })}
      {fresh === null ? null : <Button {...chip(same_topic(made, fresh))} onClick={() => makes(same_topic(made, fresh) ? null : fresh)}><Icon d={ICONS.PLUS} />New topic “{fresh}”</Button>}
    </div>
  );
}

// what was written of a field while the user wrote it too, by the mon or by
// themselves on another device
function Theirs({ text, choose, join }: { text: string; choose: (take: boolean) => void; join?: () => void }): ReactNode {
  return (
    <div role="group" aria-label="Changed meanwhile" className="rounded-2xl border border-act-ink/40 px-3 py-2.5">
      <p className="text-sm font-medium text-act-ink">Changed meanwhile</p>
      <p className="mt-1 whitespace-pre-line text-pretty wrap-anywhere">{text === "" ? "It is empty now." : text}</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button variant="outline" className={CHIP} onClick={() => choose(false)}>Keep mine</Button>
        <Button variant="outline" className={CHIP} onClick={() => choose(true)}>Take this</Button>
        {join === undefined ? null : <Button variant="outline" className={CHIP} onClick={join}>Put together</Button>}
      </div>
    </div>
  );
}

type Fields = { words: Words; set: (next: Words) => void; topics: Topic[]; folded?: boolean; opens?: () => void; since?: Meanwhile; settled?: (field: keyof Words, text: string) => void; children: ReactNode; send: () => void };

function Fields({ words, set, topics, folded = false, opens, since = {}, settled = () => {}, children, send }: Fields): ReactNode {
  const id = useId();
  const [long, setLong] = useState(false);
  const details = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState<{ at: number } | null>(null);
  useLayoutEffect(() => {
    if (caret !== null) {
      details.current?.focus();
      details.current?.setSelectionRange(caret.at, caret.at);
    }
  }, [caret]);
  const over = words.note.length - NOTE;
  const over_topic = one_line(words.topic).length - TOPIC;
  // nothing typed or pasted is cut: what is no title goes to the details
  // whole. typed: with the caret, so that who types on does so there
  const type = (text: string, typed?: number | null) => {
    const no_title = !is_title(one_line(text));
    setLong(no_title);
    set(no_title ? { ...words, text: "", note: [text.trim(), words.note].filter((x) => x !== "").join("\n\n") } : { ...words, text });
    const spaces = text.length - text.trimStart().length;
    no_title && typed != null && setCaret({ at: Math.min(Math.max(typed - spaces, 0), text.trim().length) });
  };
  const paste = (ev: ClipboardEvent<HTMLInputElement>) => {
    const { value, selectionStart, selectionEnd } = ev.currentTarget;
    const text = value.slice(0, selectionStart ?? undefined) + ev.clipboardData.getData("text") + value.slice(selectionEnd ?? value.length);
    if (!is_title(one_line(text))) {
      ev.preventDefault();
      type(text);
    }
  };
  const theirs = (field: keyof Words, join?: string) => {
    const text = since[field];
    return text === undefined ? null : <Theirs text={text} choose={(take) => settled(field, take ? text : words[field])} join={join === undefined ? undefined : () => settled(field, join)} />;
  };
  return (
    <form aria-label={folded ? undefined : "The task"} className={cn("in-[.offline]:opacity-45", !folded && "grid gap-3.5 rounded-3xl border border-ring bg-card p-4 ring-3 ring-ring/30")} onSubmit={(ev) => { ev.preventDefault(); send(); }}>
      <div className="relative grid gap-1.5">
        {folded ? null : <label htmlFor={id + "title"} className="w-fit text-sm font-medium text-muted-foreground">Title</label>}
        <Input id={id + "title"} className={cn(!folded && "rounded-2xl")} value={words.text} placeholder={folded ? "Add a task" : undefined} aria-label={folded ? "Add a task" : undefined} aria-describedby={long ? id + "long" : undefined} enterKeyHint="done" autoComplete="off" onClick={opens} onPaste={paste} onChange={(ev) => { const { value, selectionStart } = ev.target; "isComposing" in ev.nativeEvent && ev.nativeEvent.isComposing === true ? set({ ...words, text: value }) : type(value, selectionStart); }} onCompositionEnd={(ev) => type(ev.currentTarget.value, ev.currentTarget.selectionStart)} />
        {folded ? <span className="pointer-events-none absolute end-2 top-1.5 grid size-8 place-items-center rounded-full bg-secondary text-secondary-foreground"><Icon d={ICONS.PLUS} /></span> : null}
        {long && !folded && words.text === "" ? <p id={id + "long"} role="status" className="text-sm text-pretty text-act-ink">That is long for a title, so it is in the details, whole. Write a short title.</p> : null}
        {theirs("text")}
      </div>
      {folded ? null : (
        <>
          <Part id={id + "note"} label="Details">
            <Textarea ref={details} id={id + "note"} rows={2} className="min-h-18" value={words.note} placeholder="Anything worth knowing" aria-invalid={over > 0} onChange={(ev) => set({ ...words, note: ev.target.value })} />
            {over > 0 ? <p role="status" className="text-sm text-destructive">{over} characters too many: details have at most {NOTE}.</p> : null}
            {theirs("note", [words.note.trim(), since.note].join("\n\n"))}
          </Part>
          <Part id={id + "topic"} label="Topic">
            <Input id={id + "topic"} className="rounded-2xl" value={words.topic} aria-invalid={over_topic > 0} placeholder="None" autoComplete="off" onChange={(ev) => set({ ...words, topic: ev.target.value })} />
            {over_topic > 0 ? <p role="status" className="text-sm text-destructive">{over_topic} characters too many: a topic has at most {TOPIC}.</p> : null}
            <Topics typed={words.topic} topics={topics} over={over_topic > 0} pick={(topic) => set({ ...words, topic })} />
            {theirs("topic")}
          </Part>
          <div className="flex justify-end gap-2">{children}</div>
        </>
      )}
    </form>
  );
}

const is_blank = (w: Words) => [w.text, w.note, w.topic].every((x) => x.trim() === "");
const is_over = (w: Words) => w.note.length > NOTE || one_line(w.topic).length > TOPIC;
const fits = (w: Words) => one_line(w.text) !== "" && is_title(one_line(w.text)) && !is_over(w);
const as_new = ({ text, note, topic }: Words) => ({ action: "add" as const, items: [{ text, ...(note.trim() === "" ? {} : { note }), ...(topic.trim() === "" ? {} : { topic }) }] });

const DOUBLE_CLICK = 400;
const SAME_PLACE = 30;

let PRESS = { x: 0, y: 0 };

window.addEventListener("pointerdown", ({ clientX: x, clientY: y }) => { PRESS = { x, y }; }, { capture: true, passive: true });

// the second press of a double one, on a button that has gone, is not for what
// moved under it
function still(): void {
  const { x, y } = PRESS;
  const stop = (ev: MouseEvent) => {
    if (ev.detail > 0 && Math.hypot(ev.clientX - x, ev.clientY - y) < SAME_PLACE) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  };
  window.addEventListener("click", stop, true);
  requestAnimationFrame(() => setTimeout(() => window.removeEventListener("click", stop, true), DOUBLE_CLICK));
}

// for who waited: the user may have left meanwhile
function useHere(): () => boolean {
  const here = useRef(true);
  useEffect(() => () => {
    here.current = false;
  }, []);
  return () => here.current;
}

// what was typed on meanwhile stays, as a task of its own
function useAdd({ now, begun, set, latest }: ReturnType<typeof useDraft>, send: Send, leave: () => void): { adds: boolean; add: () => Promise<void> } {
  const [adds, setAdds] = useState(false);
  const here = useHere();
  const add = async () => {
    if (adds || !fits(now)) {
      return;
    }
    setAdds(true);
    if (await send(as_new(now))) {
      const next = latest();
      const typed = next?.begun === begun ? typed_since(now, next.now) : NOTHING;
      if (!is_blank(typed)) {
        set({ now: typed, was: NOTHING });
      } else if (next?.begun === begun) {
        set(null);
        here() && leave();
      }
    }
    setAdds(false);
  };
  return { adds, add };
}

// one line for a quick title, in whose place the whole form opens
export function AddForm({ monland, send }: { monland: Monland; send: Send }): ReactNode {
  const draft = useDraft(monland.mon.id, "new");
  const { now, set } = draft;
  const [opened, setOpened] = useState(false);
  const open = opened || !is_blank(now);
  const topics = useTopics(monland, open);
  const leave = () => {
    setOpened(false);
    still();
  };
  const { adds, add } = useAdd(draft, send, leave);
  return (
    <div className="px-5.5 pt-1 pb-1.5">
      <Fields words={now} set={(next) => { setOpened(true); set({ now: next, was: NOTHING }); }} topics={topics} folded={!open} opens={() => setOpened(true)} send={() => void add()}>
        <Button variant="outline" size="lg" className="pointer-coarse:h-11" onClick={() => { set(null); leave(); }}>Cancel</Button>
        <Button type="submit" size="lg" className="pointer-coarse:h-11 data-disabled:opacity-50" disabled={adds || !fits(now)} focusableWhenDisabled>Add</Button>
      </Fields>
    </div>
  );
}

const has_spec = (i: Shown) => i.spec !== undefined || i.less?.stand != null;

// item: undefined till it is read, and once it is gone, which leaves what the
// user typed of it
export function EditForm({ piece: { monland, path }, id, item, gone, send }: { piece: Piece; id: number; item: Shown | undefined; gone: boolean; send: Send }): ReactNode {
  const draft = useDraft(monland.mon.id, id, item === undefined ? NOTHING : words_of(item));
  const { now, was, begun, set, latest } = draft;
  const [since, setSince] = useState<Meanwhile>({});
  const [saves, setSaves] = useState(false);
  // each may have been taken all the same
  const unanswered = useRef<Words[]>([]);
  const here = useHere();
  const topics = useTopics(monland, true);
  const wrote = rewritten(was, now);
  const leave = () => {
    still();
    gone ? monland.go("", { back: true }) : monland.go(item_path(id, path), { replace: true });
  };
  const close = () => {
    set(null);
    leave();
  };
  const { adds, add } = useAdd(draft, send, leave);
  const type = (next: Words) => set(gone ? { now: next, was: NOTHING } : !saves && is_same(next, was) ? null : { now: next, was });
  const save = async () => {
    if (saves || item === undefined || Object.keys(since).length > 0) {
      return;
    }
    if (Object.keys(wrote).length === 0) {
      close();
      return;
    }
    setSaves(true);
    try {
      const said: unknown = JSON.parse(await monland.call("write", { id, was, now, unanswered: unanswered.current }));
      const got = said as { meanwhile: Meanwhile } | Saved;
      const next = latest();
      if ("meanwhile" in got) {
        setSince(got.meanwhile);
      } else if (next === null || (next.begun === begun && is_same(next.now, now))) {
        set(null);
        here() && leave();
      } else if (next.begun === begun) {
        set(typed_over(now, next, got));
      }
      if ("stands" in got) {
        unanswered.current = [];
      }
    } catch (err) {
      unanswered.current.push(now);
      monland.note(why(err));
    }
    setSaves(false);
  };
  // chosen with what the mon wrote in sight, so it is what the user goes on from
  const settled = (field: keyof Words, text: string) => {
    const { [field]: theirs = "", ...rest } = since;
    still();
    set({ now: { ...now, [field]: text }, was: { ...was, [field]: theirs } });
    setSince(rest);
  };
  const remove = async () => {
    if (await send({ action: "remove", ids: [id] })) {
      history_drop(id);
      const typed = latest();
      if (typed !== null && (typed.begun !== begun || !is_same(typed.now, now))) {
        return;
      }
      set(null);
      here() && monland.go("", { back: true });
    }
  };
  if (item === undefined && begun === null) {
    return gone ? <Blank>This task is gone.</Blank> : null;
  }
  const spec = item !== undefined && has_spec(item);
  const trash = <Button variant="outline" size="icon-lg" className="me-auto pointer-coarse:size-11" aria-label="Remove" onClick={spec ? undefined : () => void remove()}><Icon d={ICONS.TRASH} /></Button>;
  const cannot = gone ? adds || !fits(now) : saves || item === undefined || Object.keys(since).length > 0 || is_over(now) || (Object.keys(wrote).some((f) => f !== "topic") && !fits(now));
  return (
    <>
      {gone ? <p role="status" className="pb-3.5 text-pretty">This task is gone. What you typed is still here.</p> : null}
      <Fields words={now} set={type} topics={topics} since={gone ? {} : since} settled={settled} send={() => void (gone ? add() : save())}>
        {item === undefined ? null : spec ? <Sure title="Remove this task?" about="Its spec goes with it, its results and older versions too." verb="Remove" yes={() => void remove()}>{trash}</Sure> : <Hint text="Remove">{trash}</Hint>}
        <Button variant="outline" size="lg" className="pointer-coarse:h-11" onClick={close}>Cancel</Button>
        <Button type="submit" size="lg" className="pointer-coarse:h-11 data-disabled:opacity-50" disabled={cannot} focusableWhenDisabled>{gone ? "Add as a new task" : "Save"}</Button>
      </Fields>
    </>
  );
}
