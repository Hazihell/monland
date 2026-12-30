import { useEffect, useId, useRef, type FocusEvent, type ReactNode, type SyntheticEvent } from "react";
import { cn } from "cn";
import type { Shown } from "./item.ts";
import { Icon, ICONS } from "./icons.tsx";
import { Button, Field, Hint, Input, Sheet, SheetTitle, Sure, Textarea, useRoomy } from "./kit.tsx";
import type { Send } from "./shared.ts";

export type Draft = { id: number; text: string; topic: string };

export function draft_of(i: Shown): Draft {
  return { id: i.id, text: i.text, topic: i.topic ?? "" };
}

const has_spec = (i: Shown | undefined) => i?.spec !== undefined || i?.less?.stand != null;

export function Edit({ open, draft, set, items, send, close, removed }: { open: boolean; draft: Draft; set: (d: Draft) => void; items: Shown[]; send: Send; close: () => void; removed?: () => void }): ReactNode {
  const box = useRef<HTMLTextAreaElement>(null);
  const last = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const opened = useRef(0);
  const id = useId();
  const roomy = useRoomy();
  const item = items.find((i) => i.id === draft.id);
  const closer = () => {
    const its = opened.current;
    return () => { its === opened.current && close(); };
  };
  const save = async () => {
    if (draft.text.trim() === "") {
      return;
    }
    const done = closer();
    const same = item !== undefined && draft.text.trim() === item.text && draft.topic.trim() === (item.topic ?? "");
    if (same || (await send({ action: "update", items: [{ id: draft.id, text: draft.text, topic: draft.topic }] }))) {
      done();
    }
  };
  const remove = async () => {
    const done = closer();
    if (await send({ action: "remove", ids: [draft.id] })) {
      done();
      removed?.();
    }
  };
  useEffect(() => {
    if (!open) {
      opened.current += 1;
      last.current = null;
    }
  }, [open]);
  // the dialog and the drawer take each other's place as the window changes,
  // each with fields of its own: the one last typed in keeps its caret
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
  const trash = <Button variant="outline" size="icon-lg" className="me-auto" aria-label="Remove" onClick={has_spec(item) ? undefined : () => void remove()}><Icon d={ICONS.TRASH} /></Button>;
  return (
    <Sheet open={open} close={close} focus={focus}>
      <SheetTitle className="sr-only">Edit the item</SheetTitle>
      <form className={roomy ? "grid gap-6" : "flex min-h-0 flex-col"} onSubmit={submit}>
        <div className={cn("flex w-full flex-col gap-4", !roomy && "min-h-0 overflow-y-auto p-4")}>
          <Field id={id + "text"} label="Item">
            <Textarea ref={box} id={id + "text"} value={draft.text} rows={1} maxLength={500} aria-label="The item" enterKeyHint="done" onFocus={used} onChange={(ev) => set({ ...draft, text: ev.target.value })} onKeyDown={(ev) => { if (ev.key === "Enter" && !ev.nativeEvent.isComposing) { ev.preventDefault(); ev.currentTarget.form?.requestSubmit(); } }} />
          </Field>
          <Field id={id + "topic"} label="Topic">
            <Input id={id + "topic"} value={draft.topic} maxLength={40} placeholder="None" aria-label="Its topic" onFocus={used} onChange={(ev) => set({ ...draft, topic: ev.target.value })} />
          </Field>
        </div>
        <div className={roomy ? "flex justify-end gap-2" : "mt-auto flex shrink-0 gap-2 p-4 pt-0 pb-[max(1rem,env(safe-area-inset-bottom))]"}>
          {has_spec(item) ? <Sure title="Remove this item?" about="Its spec goes with it, its results and older versions too." verb="Remove" yes={() => void remove()}>{trash}</Sure> : <Hint text="Remove">{trash}</Hint>}
          <Button variant="outline" size="lg" onClick={close}>Cancel</Button>
          <Button type="submit" size="lg" disabled={draft.text.trim() === ""}>Save</Button>
        </div>
      </form>
    </Sheet>
  );
}
