import { Switch } from "@base-ui/react/switch";
import { cn } from "cn";
import { useId, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { Icon, ICONS } from "./icons.tsx";
import { Button, Field, Hint, Input, Sheet, SheetTitle, Textarea, useRoomy } from "./kit.tsx";
import type { Drafted } from "./setup.ts";

export function PartSheet({ open, part, taken, keep, remove, close }: { open: boolean; part: Drafted; taken: string[]; keep: (part: Drafted) => void; remove?: () => void; close: () => void }): ReactNode {
  const [now, setNow] = useState(part);
  const name = useRef<HTMLInputElement>(null);
  const id = useId();
  const roomy = useRoomy();
  const twice = taken.some((n) => n.toLowerCase() === now.name.trim().toLowerCase());
  const lacks = now.name.trim() === "" || now.says.trim() === "" || twice;
  const submit = (ev: SyntheticEvent) => {
    ev.preventDefault();
    if (!lacks) {
      keep({ ...now, name: now.name.trim(), says: now.says.trim() });
    }
  };
  return (
    <Sheet open={open} close={close} focus={remove === undefined ? () => name.current : undefined}>
      <SheetTitle className="sr-only">{remove === undefined ? "Add a part" : "Edit the part"}</SheetTitle>
      <form className={roomy ? "grid gap-6" : "flex min-h-0 flex-col"} onSubmit={submit}>
        <div className={cn("flex w-full flex-col gap-4", !roomy && "min-h-0 overflow-y-auto p-4")}>
          <Field id={id + "name"} label="Name">
            <Input ref={name} id={id + "name"} value={now.name} maxLength={40} aria-describedby={id + "why"} aria-invalid={twice} onChange={(ev) => setNow({ ...now, name: ev.target.value })} />
          </Field>
          <Field id={id + "says"} label="What goes in it">
            <Textarea id={id + "says"} value={now.says} rows={2} maxLength={300} onChange={(ev) => setNow({ ...now, says: ev.target.value })} />
          </Field>
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 font-medium">
            Needs a picture
            <Switch.Root className="group/switch inline-flex h-5 w-11 shrink-0 items-center rounded-full border-2 border-transparent bg-foreground/45 transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring/30 data-checked:border-primary data-checked:bg-primary" checked={now.picture} onCheckedChange={(picture) => setNow({ ...now, picture })}>
              <Switch.Thumb className="block h-4 w-6 rounded-full bg-background shadow-sm transition-transform data-checked:translate-x-4 dark:bg-primary-foreground" />
            </Switch.Root>
          </label>
          <p id={id + "why"} role="status" className="text-sm text-destructive empty:hidden">{twice ? "There is a part " + now.name.trim() + " already." : ""}</p>
        </div>
        <div className={roomy ? "flex justify-end gap-2" : "mt-auto flex shrink-0 justify-end gap-2 p-4 pt-0 pb-[max(1rem,env(safe-area-inset-bottom))]"}>
          {remove === undefined ? null : <Hint text="Remove"><Button variant="outline" size="icon-lg" className="me-auto" aria-label="Remove the part" onClick={remove}><Icon d={ICONS.TRASH} /></Button></Hint>}
          <Button variant="outline" size="lg" onClick={close}>Cancel</Button>
          <Button type="submit" size="lg" disabled={lacks}>{remove === undefined ? "Add" : "Done"}</Button>
        </div>
      </form>
    </Sheet>
  );
}
