import { useEffect, useId, useState, type ClipboardEvent, type ReactNode } from "react";
import { cn } from "cn";
import { useDraft } from "./draft.ts";
import { history_drop } from "./History.tsx";
import { Icon, ICONS } from "./icons.tsx";
import type { Shown } from "./item.ts";
import { Button, Hint, Input, Sure, Textarea } from "./kit.tsx";
import { one_line } from "./line.ts";
import { item_path } from "./lists.ts";
import { why, type Piece, type Send } from "./shared.ts";
import { is_title } from "./title.ts";
import { offered, same_topic, type Topic } from "./topics.ts";
import { rewritten, words_of, type Meanwhile, type Words } from "./written.ts";

type Monland = Piece["monland"];

const NOTE = 3000;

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

function Topics({ typed, topics, pick }: { typed: string; topics: Topic[]; pick: (name: string) => void }): ReactNode {
  const { shown, fresh } = offered(typed, topics);
  return shown.length === 0 && fresh === null ? null : (
    <div role="group" aria-label="Topics" className="mt-1 flex flex-wrap gap-2">
      {shown.map((name) => {
        const on = same_topic(name, typed);
        return <Button key={name} variant="outline" aria-pressed={on} className={cn(CHIP, on && "border-foreground bg-muted dark:border-foreground")} onClick={() => pick(on ? "" : name)}>{name}</Button>;
      })}
      {fresh === null ? null : <Button variant="outline" className={CHIP} onClick={() => pick(fresh)}><Icon d={ICONS.PLUS} />New topic “{fresh}”</Button>}
    </div>
  );
}

// what the mon wrote of a field while the user did too
function Theirs({ name, text, choose, join }: { name: string; text: string; choose: (take: boolean) => void; join?: () => void }): ReactNode {
  return (
    <div role="group" aria-label={"Changed by " + name} className="rounded-2xl border border-act-ink/40 px-3 py-2.5">
      <p className="text-sm font-medium text-act-ink">{name} changed it meanwhile</p>
      <p className="mt-1 whitespace-pre-line text-pretty wrap-anywhere">{text === "" ? "It is empty now." : text}</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button variant="outline" className={CHIP} onClick={() => choose(false)}>Keep mine</Button>
        <Button variant="outline" className={CHIP} onClick={() => choose(true)}>Take this</Button>
        {join === undefined ? null : <Button variant="outline" className={CHIP} onClick={join}>Put together</Button>}
      </div>
    </div>
  );
}

type Fields = { monland: Monland; words: Words; set: (next: Words) => void; topics: Topic[]; folded?: boolean; opens?: () => void; since?: Meanwhile; settled?: (field: keyof Words, text: string) => void; children: ReactNode; send: () => void };

function Fields({ monland, words, set, topics, folded = false, opens, since = {}, settled = () => {}, children, send }: Fields): ReactNode {
  const id = useId();
  const [long, setLong] = useState(false);
  const over = words.note.length - NOTE;
  // nothing typed or pasted is cut: what is no title goes to the details whole
  const type = (text: string) => {
    if (is_title(one_line(text))) {
      set({ ...words, text });
      return;
    }
    setLong(true);
    set({ ...words, text: "", note: [text.trim(), words.note].filter((x) => x !== "").join("\n\n") });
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
    return text === undefined ? null : <Theirs name={monland.mon.name} text={text} choose={(take) => settled(field, take ? text : words[field])} join={join === undefined ? undefined : () => settled(field, join)} />;
  };
  return (
    <form aria-label={folded ? undefined : "The task"} className={cn("in-[.offline]:opacity-45", !folded && "grid gap-3.5 rounded-3xl border border-ring bg-card p-4 ring-3 ring-ring/30")} onSubmit={(ev) => { ev.preventDefault(); send(); }}>
      <div className="relative grid gap-1.5">
        {folded ? null : <label htmlFor={id + "title"} className="w-fit text-sm font-medium text-muted-foreground">Title</label>}
        <Input id={id + "title"} className={cn(!folded && "rounded-2xl")} value={words.text} placeholder={folded ? "Add a task" : undefined} aria-label={folded ? "Add a task" : undefined} aria-describedby={long ? id + "long" : undefined} enterKeyHint="done" autoComplete="off" onClick={opens} onPaste={paste} onChange={(ev) => { opens?.(); type(ev.target.value); }} />
        {folded ? <span className="pointer-events-none absolute end-2 top-1.5 grid size-8 place-items-center rounded-full bg-secondary text-secondary-foreground"><Icon d={ICONS.PLUS} /></span> : null}
        {long && !folded && words.text === "" ? <p id={id + "long"} role="status" className="text-sm text-pretty text-act-ink">That is long for a title, so it is in the details, whole. Write a short title.</p> : null}
        {theirs("text")}
      </div>
      {folded ? null : (
        <>
          <Part id={id + "note"} label="Details">
            <Textarea id={id + "note"} rows={2} className="min-h-18" value={words.note} placeholder="Anything worth knowing" aria-invalid={over > 0} onChange={(ev) => set({ ...words, note: ev.target.value })} />
            {over > 0 ? <p role="status" className="text-sm text-destructive">{over} characters too many: details have at most {NOTE}.</p> : null}
            {theirs("note", [words.note.trim(), since.note].join("\n\n"))}
          </Part>
          <Part id={id + "topic"} label="Topic">
            <Input id={id + "topic"} className="rounded-2xl" value={words.topic} maxLength={40} placeholder="None" autoComplete="off" onChange={(ev) => set({ ...words, topic: ev.target.value })} />
            <Topics typed={words.topic} topics={topics} pick={(topic) => set({ ...words, topic })} />
            {theirs("topic")}
          </Part>
          <div className="flex justify-end gap-2">{children}</div>
        </>
      )}
    </form>
  );
}

const is_blank = (w: Words) => [w.text, w.note, w.topic].every((x) => x.trim() === "");
const fits = (w: Words) => one_line(w.text) !== "" && w.note.length <= NOTE;

// one line for a quick title, in whose place the whole form opens
export function AddForm({ monland, send }: { monland: Monland; send: Send }): ReactNode {
  const [{ now, was }, set] = useDraft(monland.mon.id, "new");
  const [open, setOpen] = useState(!is_blank(now));
  const [busy, setBusy] = useState(false);
  const topics = useTopics(monland, open);
  const close = () => {
    set(null);
    setOpen(false);
  };
  const add = async () => {
    if (busy || !fits(now)) {
      return;
    }
    setBusy(true);
    const ok = await send({ action: "add", items: [{ text: now.text, ...(now.note.trim() === "" ? {} : { note: now.note }), ...(now.topic.trim() === "" ? {} : { topic: now.topic }) }] });
    setBusy(false);
    ok && close();
  };
  return (
    <div className="px-5.5 pt-1 pb-1.5">
      <Fields monland={monland} words={now} set={(next) => set({ now: next, was })} topics={topics} folded={!open} opens={() => setOpen(true)} send={() => void add()}>
        <Button variant="outline" size="lg" className="pointer-coarse:h-11" onClick={close}>Cancel</Button>
        <Button type="submit" size="lg" className="pointer-coarse:h-11 data-disabled:opacity-50" disabled={busy || !fits(now)} focusableWhenDisabled>Add</Button>
      </Fields>
    </div>
  );
}

const has_spec = (i: Shown) => i.spec !== undefined || i.less?.stand != null;

export function EditForm({ piece: { monland, path }, item, send }: { piece: Piece; item: Shown; send: Send }): ReactNode {
  const [{ now, was }, set] = useDraft(monland.mon.id, item.id, words_of(item));
  const [since, setSince] = useState<Meanwhile>({});
  const [busy, setBusy] = useState(false);
  const topics = useTopics(monland, true);
  const wrote = rewritten(was, now);
  const left = () => monland.go(item_path(item.id, path), { replace: true });
  const close = () => {
    set(null);
    left();
  };
  const save = async () => {
    if (busy || Object.keys(since).length > 0) {
      return;
    }
    if (Object.keys(wrote).length === 0) {
      close();
      return;
    }
    setBusy(true);
    try {
      const got: unknown = JSON.parse(await monland.call("write", { id: item.id, was, now }));
      const { meanwhile = {} } = got as { meanwhile?: Meanwhile };
      Object.keys(meanwhile).length === 0 ? close() : setSince(meanwhile);
    } catch (err) {
      monland.note(why(err));
    }
    setBusy(false);
  };
  // chosen with what the mon wrote in sight, so it is what the user goes on from
  const settled = (field: keyof Words, text: string) => {
    const { [field]: theirs = "", ...rest } = since;
    set({ now: { ...now, [field]: text }, was: { ...was, [field]: theirs } });
    setSince(rest);
  };
  const remove = async () => {
    if (await send({ action: "remove", ids: [item.id] })) {
      set(null);
      history_drop(item.id);
      monland.go("", { back: true });
    }
  };
  const trash = <Button variant="outline" size="icon-lg" className="me-auto pointer-coarse:size-11" aria-label="Remove" onClick={has_spec(item) ? undefined : () => void remove()}><Icon d={ICONS.TRASH} /></Button>;
  return (
    <Fields monland={monland} words={now} set={(next) => set({ now: next, was })} topics={topics} since={since} settled={settled} send={() => void save()}>
      {has_spec(item) ? <Sure title="Remove this task?" about="Its spec goes with it, its results and older versions too." verb="Remove" yes={() => void remove()}>{trash}</Sure> : <Hint text="Remove">{trash}</Hint>}
      <Button variant="outline" size="lg" className="pointer-coarse:h-11" onClick={close}>Cancel</Button>
      <Button type="submit" size="lg" className="pointer-coarse:h-11 data-disabled:opacity-50" disabled={busy || Object.keys(since).length > 0 || (Object.keys(wrote).some((f) => f !== "topic") && !fits(now))} focusableWhenDisabled>Save</Button>
    </Fields>
  );
}
