import { CaretRightIcon, HandPalmIcon, PuzzlePieceIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import type { Waiting } from "../../protocol/app.ts";
import type { Ask } from "../../protocol/extension.ts";
import { Dots } from "./Dots.tsx";
import { Badge, Button, buttonVariants, Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "./kit/kit.ts";
import { note, useMonhive } from "./monhive.ts";
import { useNow } from "./Submons.tsx";

const MINUTE = 60e3;

// longer than a double click: its second one is no yes to a question that
// has just come under it
const SETTLE = 600;

const WANTS: Record<Ask["for"], string> = {
  password : "Uses a password",
  money    : "Spends money",
  send     : "Sends something",
  secret   : "Reads a saved secret",
  install  : "Installs an extension",
  remove   : "Removes an extension",
};

export function Age({ since }: { since: number }): ReactNode {
  const m = Math.floor((useNow(true) - since) / MINUTE);
  return <span>{m < 1 ? "just now" : (m < 60 ? m + "m" : m < 1440 ? Math.floor(m / 60) + "h" : Math.floor(m / 1440) + "d") + " ago"}</span>;
}

export function From({ parts }: { parts: ReactNode[] }): ReactNode {
  return <CardDescription className="flex gap-1.5 wrap-anywhere"><PuzzlePieceIcon className="mt-0.5 size-4 shrink-0" /><Dots parts={parts} /></CardDescription>;
}

function Question({ ask, since }: { ask: Ask; since: number }): ReactNode {
  const [settled, setSettled] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE);
    return () => clearTimeout(timer);
  }, []);
  const answer = async (ok: boolean, always = false) => {
    setBusy(true);
    const out = await post("/api/asks/" + ask.id, { ok, always });
    if (out.error !== undefined) {
      note(text_of(out.error));
      setBusy(false);
    }
  };
  const off = busy || !settled;
  return (
    <Card size="sm" role="group" aria-label={ask.text} className="gap-3">
      <CardHeader>
        <CardTitle className="text-base text-pretty wrap-anywhere whitespace-pre-line">{ask.text}</CardTitle>
        <From parts={[ask.extension ?? "Your mon", WANTS[ask.for], <Age since={since} />]} />
      </CardHeader>
      {ask.input.length === 0 ? null : (
        <CardContent>
          <dl className="grid max-h-[40dvh] gap-3 overflow-y-auto rounded-2xl bg-muted p-3 text-sm" aria-label="What it is given" tabIndex={0}>
            {ask.input.map(([key, text]) => <div key={key} className="wrap-anywhere"><dt className="font-mono text-xs text-muted-foreground">{key}</dt><dd className="whitespace-pre-wrap">{text}</dd></div>)}
          </dl>
        </CardContent>
      )}
      <CardContent className="grid gap-3">
        {ask.always ? <p className="text-sm text-pretty wrap-anywhere text-muted-foreground">Always: it won't ask again for <b className="font-medium text-foreground">{ask.scope}</b>, until you revoke that in Settings.</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="lg" disabled={off} onClick={() => void answer(false)}>No</Button>
          {ask.always ? <Button variant="outline" size="lg" disabled={off} onClick={() => void answer(true, true)}>Always</Button> : null}
          <Button size="lg" disabled={off} onClick={() => void answer(true)}>Yes</Button>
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
  return useMonhive((s) => s.team.find((m) => m.id === mon)?.waiting ?? NONE);
}

// the questions, the one asked first on top
export function Questions({ waiting }: { waiting: Waiting[] }): ReactNode {
  const all = waiting.flatMap((w) => (w.$ === "ask" ? [w] : []));
  // one that moves up as another is answered is made anew, so it settles again
  return all.map((w) => <Question key={w.ask.id + all.length} ask={w.ask} since={w.since} />);
}

// the mon's questions, and its cards that wait on the user, which its chat shows
export function Asked({ mon, waiting }: { mon: string; waiting: Waiting[] }): ReactNode {
  return (
    <>
      <Questions waiting={waiting} />
      {waiting.map((w) => (w.$ !== "card" ? null : (
        <Card key={w.extension + "/" + w.key} size="sm" role="group" aria-label={w.title}>
          <CardHeader>
            <CardTitle className="text-base text-pretty wrap-anywhere">{w.title}</CardTitle>
            <From parts={[w.extension, <Age since={w.since} />]} />
            <CardAction><Link to="/m/$mon" params={{ mon }} className={buttonVariants({ variant: "outline", size: "lg" })}>Open<CaretRightIcon /></Link></CardAction>
          </CardHeader>
        </Card>
      )))}
    </>
  );
}
