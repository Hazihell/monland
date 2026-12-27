import { CaretDownIcon, CaretRightIcon, CheckIcon, HandPalmIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import * as Md from "../../lib/md.ts";
import type { Waiting } from "../../protocol/app.ts";
import { To } from "./AddonLink.tsx";
import { api, failure, posting } from "./api.ts";
import { Age, From } from "./Asked.tsx";
import { Hint } from "./Hint.tsx";
import { Alert, AlertDescription, Button, buttonVariants, Card, CardContent, Collapsible, CollapsibleContent, CollapsibleTrigger, Spinner } from "./kit/kit.ts";
import { Blocks, PROSE } from "./Markdown.tsx";
import { note, useMonland } from "./monland.ts";
import { useStill } from "./settled.ts";
import { Answers, ToChat, Words } from "./Waiting.tsx";

// what an addon says waits on the user
export function Entry({ mon, w }: { mon: string; w: Extract<Waiting, { $: "put" }> }): ReactNode {
  const id = useId();
  const buttons = useRef<HTMLDivElement>(null);
  const { awake, still } = useStill(buttons);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState<string | null | undefined>(undefined);
  const name = useMonland((s) => s.pieces.find((x) => x.addon === w.addon)?.name ?? w.addon);
  const { to, done, options } = w;
  const off = { disabled: busy || !awake, focusableWhenDisabled: true, className: "data-disabled:opacity-50" };
  const tick = async (ev: MouseEvent, call: string) => {
    if (!ev.nativeEvent.isTrusted || !still()) {
      return;
    }
    setBusy(true);
    const got = await api("/api/addons/:id/call", { id: w.addon, init: posting({ mon, name: call, input: { key: w.key }, pressed: true }) });
    if (!got.ok) {
      note(failure(got));
    }
    setBusy(false);
  };
  const read = () => void api("/api/addons/:id/note", { id: w.addon, query: { mon, key: w.key } }).then((got) => setText(got.ok ? got.data.note : null));
  return (
    <Card size="sm" role="group" aria-labelledby={id} className="gap-3">
      <Collapsible onOpenChange={(open) => open && read()}>
        <CardContent className="grid gap-1.5">
          <p id={id} className="text-pretty wrap-break-word"><Words text={w.text} /></p>
          {w.needs === undefined ? null : <p className="flex items-center gap-1.5 text-sm font-semibold text-act-ink"><HandPalmIcon weight="fill" className="size-4 shrink-0" />{w.needs}</p>}
          <From parts={[name, <Age since={w.since} />]} />
          <div ref={buttons} className="flex items-center gap-2">
            {w.noted ? <CollapsibleTrigger render={<Button variant="ghost" size="sm" className="-ms-2.5 text-act-ink" />}>Note<CaretDownIcon weight="bold" className="size-3.5 transition-transform group-aria-expanded/button:rotate-180" /></CollapsibleTrigger> : null}
            <span className="flex-1" />
            {to === undefined ? null : <ToChat mon={mon} w={{ to, text: w.text }} variant="outline" />}
            {done === undefined ? null : <Hint text="Done"><Button variant="outline" size="icon-lg" aria-label="Done" {...off} className={cn(off.className, "text-muted-foreground")} onClick={(ev) => void tick(ev, done)}><CheckIcon className="size-5" /></Button></Hint>}
            {to === undefined ? null : <To to={to} className={buttonVariants({ variant: "outline", size: "lg" })}>Open<CaretRightIcon /></To>}
          </div>
        </CardContent>
        <CollapsibleContent className={cn(PROSE, "px-(--card-spacing) pt-2 text-sm wrap-break-word text-muted-foreground")}>
          {text === undefined ? <Spinner /> : text === null ? <Alert variant="destructive"><AlertDescription>Could not read the note.</AlertDescription></Alert> : <Blocks x={Md.md_parse(text)} />}
        </CollapsibleContent>
      </Collapsible>
      {options === undefined || to === undefined ? null : <CardContent><Answers mon={mon} w={{ to, text: w.text, options }} /></CardContent>}
    </Card>
  );
}
