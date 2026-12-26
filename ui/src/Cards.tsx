import { CaretRightIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import * as Md from "../../lib/md.ts";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import { field_wrong, type Card as CardData, type Field, type ShownCard, type Value } from "../../protocol/addon.ts";
import { From, Needed, Questions, useWaiting } from "./Asked.tsx";
import { Button, Card, CardAction, CardContent, CardHeader, CardTitle, Collapsible, CollapsibleContent, CollapsibleTrigger, FieldError, FieldGroup, Progress, ProgressLabel, ProgressValue } from "./kit/kit.ts";
import { Live, type TypedIn } from "./Live.tsx";
import { Blocks, PROSE } from "./Markdown.tsx";
import { useMonland } from "./monland.ts";
import { Place } from "./Rows.tsx";
import { draft_of, value_of, ValueField, type Draft } from "./ValueField.tsx";

type Block = CardData["blocks"][number];
type Press = Extract<Block, { $: "buttons" }>["buttons"][number];

const LOOK = { main: "default", plain: "outline", danger: "destructive" } as const;

function draft(field: Field, drafts: Record<string, Draft>): Draft {
  const typed = drafts[field.key];
  const words = field.$ === "text" || field.$ === "secret";
  const fits = typed !== undefined && (words ? typeof typed === "string" : typed === "" || field_wrong(field, value_of(field, typed)) === null);
  return fits ? typed : draft_of(field, "def" in field ? field.def ?? null : null);
}

function Shown({ addon, opening, card, ...typing }: ShownCard & TypedIn): ReactNode {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const sent = useRef(Promise.resolve(true));
  const fields = card.blocks.flatMap((b) => (b.$ === "inputs" ? b.fields : []));
  const main = card.blocks.flatMap((b) => (b.$ === "buttons" ? b.buttons : [])).find((b) => b.look === "main");
  const at = "/api/addons/" + addon + "/cards/" + card.key;
  const press = async (action: string) => {
    setBusy(true);
    if (!(await sent.current)) {
      setBusy(false);
      return;
    }
    const values: Record<string, Value> = Object.fromEntries(fields.map((f): [string, Value] => [f.key, value_of(f, draft(f, drafts))]).filter(([, value]) => value !== null));
    const out = await post(at, { action, values });
    setBusy(false);
    setWhy(out.error === undefined ? "" : text_of(out.error));
    if (out.error === undefined) {
      setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([key]) => !fields.some((f) => f.$ === "secret" && f.key === key))));
    }
  };
  const button = (b: Press) => (
    <Button key={b.action} type={b === main ? "submit" : "button"} variant={LOOK[b.look]} className="h-auto min-h-10 max-w-full py-1 whitespace-normal wrap-anywhere" disabled={busy} onClick={b === main ? undefined : () => void press(b.action)}>{b.label}</Button>
  );
  const block = (b: Block): ReactNode => {
    switch (b.$) {
      case "text": return <div className={PROSE}><Blocks x={Md.md_parse(b.text)} /></div>;
      case "progress": return <Progress value={Math.min(b.done, b.total)} max={b.total}><ProgressLabel className="min-w-0 wrap-anywhere">{b.label}</ProgressLabel><ProgressValue>{() => b.done.toLocaleString("en-US") + " of " + b.total.toLocaleString("en-US")}</ProgressValue></Progress>;
      case "inputs": return <FieldGroup className="gap-4 pointer-coarse:**:data-[slot=input]:h-11 pointer-coarse:**:data-[slot=native-select]:h-11">{b.fields.map((f) => <ValueField key={f.key} field={f} draft={draft(f, drafts)} set={(to) => setDrafts((all) => ({ ...all, [f.key]: to }))} />)}</FieldGroup>;
      case "buttons": return <div className="flex flex-wrap gap-2">{b.buttons.map(button)}</div>;
      case "live": return <Live key={opening} at={at} opening={opening} title={card.title} block={b} sent={sent} {...typing} />;
    }
  };
  const body = (
    <form className="contents" autoComplete="off" onSubmit={(ev) => { ev.preventDefault(); main !== undefined && !busy && void press(main.action); }}>
      {card.blocks.map((b, k, all) => <CardContent key={b.$ + all.slice(0, k).filter((x) => x.$ === b.$).length}>{block(b)}</CardContent>)}
      {why === "" ? null : <CardContent><FieldError>{why}</FieldError></CardContent>}
    </form>
  );
  return card.folded && !card.waits ? (
    <Collapsible render={<Card size="sm" role="group" aria-label={card.title} className="gap-0 py-0" />}>
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 px-4 text-left text-sm">
        <span className="min-w-0 flex-1 truncate">{card.title}</span>
        <CaretRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-4 pb-4">{body}</CollapsibleContent>
    </Collapsible>
  ) : (
    <Card size="sm" role="group" aria-label={card.title}>
      <CardHeader>
        <CardTitle className="text-lg text-pretty wrap-anywhere">{card.title}</CardTitle>
        <From parts={[addon]} />
        {card.waits ? <CardAction><Needed /></CardAction> : null}
      </CardHeader>
      {body}
    </Card>
  );
}

export function Cards(): ReactNode {
  const cards = useMonland((s) => s.cards);
  const waiting = useWaiting(useMonland((s) => s.mon));
  // kept here, as a card is gone for a moment while Monland restarts, and may
  // come back under another key
  const [typed_in, set_typed_in] = useState<TypedIn["typed_in"]>(null);
  const cut_off = typed_in !== null && !cards.some((c) => c.opening === typed_in.opening);
  const all = useRef<HTMLDivElement>(null);
  // before the live picture's own onFocus, which sets it. A click beside every
  // field gives the focus to the chat around them
  useEffect(() => {
    const goes = (ev: FocusEvent) => (ev.target as Element).contains(all.current) || set_typed_in(null);
    document.addEventListener("focusin", goes, true);
    return () => document.removeEventListener("focusin", goes, true);
  }, []);
  return (
    <div ref={all} className="contents">
      {cards.map((c) => <Place key={c.addon + "/" + c.card.key}><Shown {...c} typed_in={typed_in} cut_off={cut_off} set_typed_in={set_typed_in} /></Place>)}
      {waiting.some((w) => w.$ === "ask") ? <Place><div className="grid grid-cols-1 gap-3"><Questions waiting={waiting} /></div></Place> : null}
    </div>
  );
}
