import { CaretRightIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import * as Md from "../../lib/md.ts";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import { field_wrong, type Card as CardData, type EndedCard, type Field, type ShownCard, type Value } from "../../protocol/addon.ts";
import { Answers } from "./Answers.tsx";
import { From, Needed, Questions, useWaiting } from "./Asked.tsx";
import type { CardStep } from "./Back.tsx";
import { Card, CardAction, CardContent, CardHeader, CardTitle, Collapsible, CollapsibleContent, CollapsibleTrigger, FieldError, FieldGroup, Progress, ProgressLabel, ProgressValue } from "./kit/kit.ts";
import { Live, type Fill, type TypedIn } from "./Live.tsx";
import { Blocks, PROSE } from "./Markdown.tsx";
import { useMedia } from "./media.ts";
import { note, useMonland } from "./monland.ts";
import { Place } from "./Rows.tsx";
import { Screen } from "./Screen.tsx";
import { useSettled } from "./settled.ts";
import { draft_of, value_of, ValueField, type Draft } from "./ValueField.tsx";
import { uuid } from "./view.ts";

type Block = CardData["blocks"][number];
type Picture = Extract<Block, { $: "live" }>;

// a tablet's keyboard makes the view as low as a phone on its side, but not the device
const PHONE = matchMedia("(width < 48rem), (pointer: coarse) and ((device-width < 30rem) or (device-height < 30rem))");

const GONE = "This page is gone from the chat.";
// what is told within 15 seconds, on a slow phone too
const BACK_MS = 14e3;
const BACK_AFTER_ALL_MS = 3e3;

const LOOK = { main: "default", plain: "outline", danger: "destructive" } as const;

function draft(field: Field, drafts: Record<string, Draft>): Draft {
  const typed = drafts[field.key];
  const words = field.$ === "text" || field.$ === "secret";
  const fits = typed !== undefined && (words ? typeof typed === "string" : typed === "" || field_wrong(field, value_of(field, typed)) === null);
  return fits ? typed : draft_of(field, "def" in field ? field.def ?? null : null);
}

function id_of({ addon, card }: ShownCard): string {
  return addon + "/" + card.key;
}

function press_of({ card }: ShownCard): string {
  return card.blocks.find((b) => b.$ === "live")?.screen?.press ?? "";
}

function Shown({ addon, opening, card, step, pressed, ...typing }: ShownCard & TypedIn & { step: CardStep; pressed: (press: string) => void }): ReactNode {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const phone = useMedia(PHONE);
  const mon = useMonland((s) => s.team.find((m) => m.id === s.mon)?.name) ?? "Your mon";
  const sent = useRef(Promise.resolve(true));
  const pressing = useRef(false);
  const fields = card.blocks.flatMap((b) => (b.$ === "inputs" ? b.fields : []));
  const buttons = card.blocks.flatMap((b) => (b.$ === "buttons" ? b.buttons : []));
  const main = buttons.find((b) => b.look === "main");
  // a card may ask something else in the same place, under a finger or a key that answers what was there
  const known = useSettled(JSON.stringify([opening, fields.map((f) => f.key), buttons.map((b) => b.action)]));
  const off = busy || !known;
  const at = "/api/addons/" + addon + "/cards/" + card.key;
  const id = id_of({ addon, opening, card });
  const press = async (action: string, then = () => {}) => {
    setBusy(true);
    pressing.current = true;
    const all_sent = await sent.current;
    pressing.current = false;
    if (!all_sent) {
      setBusy(false);
      return;
    }
    const values: Record<string, Value> = Object.fromEntries(fields.map((f): [string, Value] => [f.key, value_of(f, draft(f, drafts))]).filter(([, value]) => value !== null));
    const mine = uuid();
    pressed(mine);
    const out = await post(at, { action, values, press: mine });
    setBusy(false);
    setWhy(out.error === undefined ? "" : text_of(out.error));
    if (out.error === undefined) {
      then();
      setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([key]) => !fields.some((f) => f.$ === "secret" && f.key === key))));
    }
  };
  const live = (b: Picture, fill?: Fill, under?: ReactNode) => <Live key={opening} at={at} opening={opening} title={card.title} block={b} sent={sent} pressing={pressing} fill={fill} under={under} {...typing} />;
  const block = (b: Block): ReactNode => {
    switch (b.$) {
      case "text": return <div className={PROSE}><Blocks x={Md.md_parse(b.text)} /></div>;
      case "progress": return <Progress value={Math.min(b.done, b.total)} max={b.total}><ProgressLabel className="min-w-0 wrap-anywhere">{b.label}</ProgressLabel><ProgressValue>{() => b.done.toLocaleString("en-US") + " of " + b.total.toLocaleString("en-US")}</ProgressValue></Progress>;
      case "inputs": return <FieldGroup className="gap-4 pointer-coarse:**:data-[slot=input]:h-11 pointer-coarse:**:data-[slot=native-select]:h-11">{b.fields.map((f) => <ValueField key={f.key} field={f} draft={draft(f, drafts)} set={(to) => setDrafts((all) => ({ ...all, [f.key]: to }))} />)}</FieldGroup>;
      case "buttons": return <Answers off={off} button="h-auto min-h-10 max-w-full py-1 whitespace-normal wrap-anywhere" all={b.buttons.map((x) => ({ id: x.action, label: x.label, type: x === main ? "submit" : "button", variant: LOOK[x.look], act: () => void press(x.action) }))} />;
      case "live": return live(b);
    }
  };
  // goes to the field the user is in, wherever that has moved: a phone's keyboard moves the card as it opens
  const enter = (ev: KeyboardEvent) => {
    if (ev.key === "Enter" && !ev.defaultPrevented && ev.target instanceof HTMLInputElement && !ev.nativeEvent.isComposing) {
      ev.preventDefault();
      main !== undefined && !off && !ev.repeat && void press(main.action);
    }
  };
  const form = (inside: ReactNode) => <form className="contents" autoComplete="off" onKeyDown={enter} onSubmit={(ev) => ev.preventDefault()}>{inside}</form>;
  const contents = (all: Block[]) => all.map((b, k) => <CardContent key={b.$ + all.slice(0, k).filter((x) => x.$ === b.$).length}>{block(b)}</CardContent>);
  const wrong = why === "" ? null : <CardContent><FieldError>{why}</FieldError></CardContent>;
  const picture = card.blocks.find((b) => b.$ === "live");
  if (phone && picture?.screen !== undefined) {
    const { place, done } = picture.screen;
    const title = card.waits ? mon + " needs you on " + place : card.title;
    const texts = card.blocks.filter((b) => b.$ === "text");
    const others = card.blocks.flatMap((b): Block[] => {
      const buttons = b.$ === "buttons" ? b.buttons.filter((x) => x.action !== done) : [];
      return b === texts[0] ? [] : b.$ !== "buttons" ? [b] : buttons.length === 0 ? [] : [{ ...b, buttons }];
    });
    const [over, under] = [others.slice(0, others.indexOf(picture)), others.slice(others.indexOf(picture) + 1)];
    const row = (all: Block[], more: ReactNode = null) => (all.length === 0 && more === null ? null : <div className="grid shrink-0 gap-2 px-4 py-2">{contents(all)}{more}</div>);
    return (
      <Card size="sm" role="group" aria-label={title}>
        <CardHeader><CardTitle className="text-lg text-pretty wrap-anywhere">{title}</CardTitle></CardHeader>
        {contents(texts.filter((b) => b.text !== ""))}
        <CardContent><Answers size="lg" button="w-full" all={[{ id: "open", label: "Open", act: () => step.show(id) }]} /></CardContent>
        {step.open !== id ? null : (
          <Screen place={place} over={JSON.stringify([over.map((b) => (b.$ === "buttons" ? b.buttons.map((x) => x.action) : b.$)), why, busy && over.length > 0])} busy={busy} done={() => void press(done, () => step.hide(id))} hide={() => step.hide(id)}>
            {(fill) => form(<>{row(over, wrong)}{live(picture, fill, fill.keyboard ? null : row(under))}</>)}
          </Screen>
        )}
      </Card>
    );
  }
  const body = form(<>{contents(card.blocks)}{wrong}</>);
  return card.folded && !card.waits ? (
    <Collapsible data-slot="card" render={<Card size="sm" role="group" aria-label={card.title} className="gap-0 py-0" />}>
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

function useScreen(cards: ShownCard[], { open, show, hide }: CardStep): (press: string) => void {
  const pressed = useRef(new Set<string>());
  const went = useRef(0);
  const greeted = useMonland((s) => s.greeted);
  const away = open !== undefined && !cards.some((c) => id_of(c) === open);
  useEffect(() => {
    went.current = Date.now();
  }, [away, open]);
  useEffect(() => {
    if (!greeted || !away) {
      return undefined;
    }
    const over = new AbortController();
    const gone = (why: string) => {
      over.abort();
      hide(open);
      why === "" || note(why);
    };
    // without a reason its addon, or the server, may only be starting again
    const left = went.current + BACK_MS - Date.now();
    const timer = setTimeout(() => gone(GONE), left > 0 ? left : BACK_AFTER_ALL_MS);
    const [addon, key] = open.split("/");
    void fetch("/api/addons/" + addon + "/cards/" + key, { signal: over.signal }).then((res) => res.json()).then(({ why }: Partial<EndedCard>) => typeof why === "string" && !over.signal.aborted && gone(why)).catch(() => {});
    return () => {
      over.abort();
      clearTimeout(timer);
    };
  }, [away, greeted, open, hide]);
  useEffect(() => {
    const wanted = greeted && open === undefined ? cards.find((c) => pressed.current.delete(press_of(c))) : undefined;
    wanted !== undefined && PHONE.matches && show(id_of(wanted));
  }, [cards, greeted, open, show]);
  return (press) => pressed.current.add(press);
}

export function Cards({ step }: { step: CardStep }): ReactNode {
  const cards = useMonland((s) => s.cards);
  const pressed = useScreen(cards, step);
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
      {cards.map((c) => <Place key={id_of(c)} id={"card-" + id_of(c)}><Shown {...c} step={step} pressed={pressed} typed_in={typed_in} cut_off={cut_off} set_typed_in={set_typed_in} /></Place>)}
      {waiting.some((w) => w.$ === "ask") ? <Place><div className="grid grid-cols-1 gap-3"><Questions waiting={waiting} /></div></Place> : null}
    </div>
  );
}
