import { CaretRightIcon, HandPalmIcon, PuzzlePieceIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useRef, useState, type ReactNode } from "react";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import type { Waiting } from "../../protocol/app.ts";
import type { Ask } from "../../protocol/addon.ts";
import { needs_of } from "./Back.tsx";
import { asked_name, asked_of } from "../../lib/answers.ts";
import { Dots } from "./Dots.tsx";
import { Check, Entry } from "./Entry.tsx";
import type { Kept } from "./kept.ts";
import { Badge, Button, buttonVariants, Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "./kit/kit.ts";
import { note, useMonland } from "./monland.ts";
import { useStill } from "./settled.ts";
import { useNow } from "./Submons.tsx";
import { STRUCK } from "./Waiting.tsx";

const MINUTE = 60e3;

const WANTS: Record<Ask["for"], string> = {
  password : "Uses a password",
  money    : "Spends money",
  send     : "Sends something",
  secret   : "Reads a saved secret",
  install  : "Installs an addon",
  remove   : "Removes an addon",
};

export function Age({ since }: { since: number }): ReactNode {
  const m = Math.floor((useNow(true) - since) / MINUTE);
  return <span>{m < 1 ? "just now" : (m < 60 ? m + "m" : m < 1440 ? Math.floor(m / 60) + "h" : Math.floor(m / 1440) + "d") + " ago"}</span>;
}

export function From({ parts }: { parts: ReactNode[] }): ReactNode {
  return <CardDescription className="flex gap-1.5 wrap-anywhere"><PuzzlePieceIcon className="mt-0.5 size-4 shrink-0" /><Dots parts={parts} /></CardDescription>;
}

function Question({ ask, since, handled = false }: { ask: Ask; since: number; handled?: boolean }): ReactNode {
  const buttons = useRef<HTMLDivElement>(null);
  const { awake, still } = useStill(buttons);
  const [busy, setBusy] = useState(false);
  const answer = async (ok: boolean, always = false) => {
    if (!still()) {
      return;
    }
    setBusy(true);
    const out = await post("/api/asks/" + ask.id, { ok, always });
    if (out.error !== undefined) {
      note(text_of(out.error));
      setBusy(false);
    }
  };
  const off = { disabled: busy || handled || !awake, focusableWhenDisabled: true, className: "data-disabled:opacity-50" };
  return (
    <Card size="sm" role="group" aria-label={ask.text} className="gap-3">
      <CardHeader>
        <CardTitle className={cn("text-base text-pretty wrap-anywhere whitespace-pre-line", handled && STRUCK)}>{ask.text}</CardTitle>
        <From parts={[ask.addon ?? "Your mon", WANTS[ask.for], <Age since={since} />]} />
      </CardHeader>
      {ask.input.length === 0 ? null : (
        <CardContent>
          <dl className="grid max-h-[40dvh] gap-3 overflow-y-auto rounded-2xl bg-muted p-3 text-sm" aria-label="What it is given" tabIndex={0}>
            {ask.input.map(([key, text]) => <div key={key} className="wrap-anywhere"><dt className="font-mono text-xs text-muted-foreground">{key}</dt><dd className="whitespace-pre-wrap">{text}</dd></div>)}
          </dl>
        </CardContent>
      )}
      <CardContent className="grid gap-3">
        {ask.always ? <p className="text-sm text-pretty wrap-anywhere text-muted-foreground">Always: all your mons may do this for <b className="font-medium text-foreground">{ask.scope}</b> without asking, until you revoke that in Settings.</p> : null}
        <div ref={buttons} className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="lg" {...off} onClick={() => void answer(false)}>No</Button>
          {ask.always ? <Button variant="outline" size="lg" {...off} onClick={() => void answer(true, true)}>Always</Button> : null}
          <Button size="lg" {...off} onClick={() => void answer(true)}>Yes</Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function Needed(): ReactNode {
  return <Badge variant="secondary" className="text-act-ink"><HandPalmIcon />Needs you</Badge>;
}

const NONE: Waiting[] = [];

export function useWaiting(mon: string): Waiting[] {
  return useMonland((s) => s.team.find((m) => m.id === mon)?.waiting ?? NONE);
}

export function Questions({ waiting }: { waiting: Waiting[] }): ReactNode {
  return waiting.map((w) => (w.$ === "ask" ? <Question key={w.ask.id} ask={w.ask} since={w.since} /> : null));
}

export function Asked({ all }: { all: Kept[] }): ReactNode {
  return all.map(({ mon, w, waits }) => {
    switch (w.$) {
      case "ask":
        return <Question key={w.ask.id} ask={w.ask} since={w.since} handled={!waits} />;
      case "card":
        return (
          <Card key={"card/" + w.addon + "/" + w.key} size="sm" role="group" aria-label={w.title}>
            <CardHeader>
              <CardTitle className={cn("text-base text-pretty wrap-anywhere", !waits && STRUCK)}>{w.title}</CardTitle>
              <From parts={[w.addon, <Age since={w.since} />]} />
              <CardAction className={waits ? undefined : "invisible"}><Link to="/m/$mon" params={{ mon }} search={needs_of} onClick={() => document.getElementById("card-" + w.addon + "/" + w.key)?.scrollIntoView({ block: "center" })} className={buttonVariants({ variant: "outline", size: "lg" })}>Open<CaretRightIcon /></Link></CardAction>
            </CardHeader>
          </Card>
        );
      default: {
        const key = asked_name(asked_of(w)) + "/" + w.stamp;
        return w.$ === "put" && w.check === true ? <Check key={key} mon={mon} w={w} handled={!waits} /> : <Entry key={key} mon={mon} w={w} handled={!waits} />;
      }
    }
  });
}
