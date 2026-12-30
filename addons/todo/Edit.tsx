import { useEffect, useId, useRef, type FocusEvent, type ReactNode, type SyntheticEvent } from "react";
import { cn } from "cn";
import type { Shown } from "./item.ts";
import { Icon, ICONS } from "./icons.tsx";
import { Button, Field, Hint, Input, Sheet, SheetTitle, Sure, Textarea, useRoomy } from "./kit.tsx";
import type { Send } from "./shared.ts";

// was: what the fields opened with: only what the user changed of it is sent
export type Draft = { id: number; text: string; topic: string; was: { text: string; topic: string } };

export const NO_DRAFT: Draft = { id: 0, text: "", topic: "", was: { text: "", topic: "" } };

export function draft_of(i: Shown): Draft {
  const was = { text: i.text, topic: i.topic ?? "" };
  return { id: i.id, ...was, was };
}

const has_spec = (i: Shown | undefined) => i?.spec !== undefined || i?.less?.stand != null;

export function Edit({ open, draft, set, item, send, close, removed }: { open: boolean; draft: Draft; set: (d: Draft) => void; item: Shown | undefined; send: Send; close: () => void; removed?: () => void }): ReactNode {
  const box = useRef<HTMLTextAreaElement>(null);
  const last = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const id = useId();
  const roomy = useRoomy();
  const save = async () => {
    if (draft.text.trim() === "") {
      return;
    }
    const text = draft.text.trim() === draft.was.text ? {} : { text: draft.text };
    const topic = draft.topic.trim() === draft.was.topic ? {} : { topic: draft.topic };
    const change = { ...text, ...topic };
    if (Object.keys(change).length === 0 || (await send({ action: "update", items: [{ id: draft.id, ...change }] }))) {
      close();
    }
  };
  const remove = async () => {
    if (await send({ action: "remove", ids: [draft.id] })) {
      close();
      removed?.();
    }
  };
  useEffect(() => {
    if (!open) {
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
      <SheetTitle className="sr-only">Edit the task</SheetTitle>
      <form className={roomy ? "grid gap-6" : "flex min-h-0 flex-col"} onSubmit={submit}>
        <div className={cn("flex w-full flex-col gap-4", !roomy && "min-h-0 overflow-y-auto p-4")}>
          <Field id={id + "text"} label="Task">
            <Textarea ref={box} id={id + "text"} value={draft.text} rows={1} maxLength={500} aria-label="The task" enterKeyHint="done" onFocus={used} onChange={(ev) => set({ ...draft, text: ev.target.value })} onKeyDown={(ev) => { if (ev.key === "Enter" && !ev.nativeEvent.isComposing) { ev.preventDefault(); ev.currentTarget.form?.requestSubmit(); } }} />
          </Field>
          <Field id={id + "topic"} label="Topic">
            <Input id={id + "topic"} value={draft.topic} maxLength={40} placeholder="None" aria-label="Its topic" onFocus={used} onChange={(ev) => set({ ...draft, topic: ev.target.value })} />
          </Field>
        </div>
        <div className={roomy ? "flex justify-end gap-2" : "mt-auto flex shrink-0 gap-2 p-4 pt-0 pb-[max(1rem,env(safe-area-inset-bottom))]"}>
          {has_spec(item) ? <Sure title="Remove this task?" about="Its spec goes with it, its results and older versions too." verb="Remove" yes={() => void remove()}>{trash}</Sure> : <Hint text="Remove">{trash}</Hint>}
          <Button variant="outline" size="lg" onClick={close}>Cancel</Button>
          <Button type="submit" size="lg" disabled={draft.text.trim() === ""}>Save</Button>
        </div>
      </form>
    </Sheet>
  );
}
