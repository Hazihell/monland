import { ArrowSquareOutIcon, CheckCircleIcon, WarningIcon } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { create } from "zustand";
import { text_of } from "../../lib/json.ts";
import type { Whose, SignInState } from "../../protocol/model.ts";
import type { SignInLine as Line } from "../../protocol/app.ts";
import { post } from "../../lib/post.ts";
import { DAY, moment_said } from "../../lib/time.ts";
import { api } from "./api.ts";
import { Group, Row } from "./Form.tsx";
import { Button, buttonVariants, FieldDescription, FieldError, Input } from "./kit/kit.ts";

type Step =
  | { $: "closed" }
  | { $: "starting" }
  | { $: "open"; id: string; url: string; code: string; sending: boolean }
  | { $: "done" }
  | { $: "failed"; why: string };

const CLOSED: Step = { $: "closed" };

const WEEK = 7 * DAY;

const useSteps = create<Record<string, Step>>(() => ({}));

function key_of(whose: Whose): string {
  return whose.provider + ":" + whose.account;
}

function step_set(key: string, step: Step): void {
  useSteps.setState({ [key]: step });
}

async function start(whose: Whose, key: string): Promise<void> {
  step_set(key, { $: "starting" });
  const out = await post("/api/signins", whose);
  step_set(key, out.error === undefined ? { $: "open", id: text_of(out.id), url: text_of(out.url), code: "", sending: false } : { $: "failed", why: text_of(out.error) });
}

async function send(key: string, step: Extract<Step, { $: "open" }>): Promise<void> {
  step_set(key, { ...step, sending: true });
  const out = await post("/api/signins/code", { id: step.id, code: step.code });
  step_set(key, out.error === undefined ? { $: "done" } : { $: "failed", why: text_of(out.error) });
}

export function useSigning(place: string): boolean {
  return useSteps((s) => (s[place] ?? CLOSED).$ !== "closed");
}

export function SignIn({ whose, place }: { whose: Whose; place: string }): ReactNode {
  const step = useSteps((s) => s[place] ?? CLOSED);
  if (step.$ === "closed" || step.$ === "starting") {
    return <div><Button size="sm" disabled={step.$ === "starting"} onClick={() => void start(whose, place)}>Sign in</Button></div>;
  }
  if (step.$ === "done") {
    return <p className="flex items-center gap-1.5 text-sm font-medium text-ok" role="status"><CheckCircleIcon size={18} weight="fill" /> Signed in</p>;
  }
  if (step.$ === "failed") {
    return (
      <div className="grid justify-items-start gap-2">
        <FieldError>{step.why}</FieldError>
        <Button variant="secondary" size="sm" onClick={() => void start(whose, place)}>Try again</Button>
      </div>
    );
  }
  return (
    <form className="grid justify-items-start gap-2" onSubmit={(ev) => { ev.preventDefault(); void send(place, step); }}>
      <a className={buttonVariants({ variant: "secondary", size: "sm" })} href={step.url} target="_blank" rel="noreferrer">Open the sign-in page <ArrowSquareOutIcon /></a>
      <FieldDescription>Sign in there, then paste the code it shows.</FieldDescription>
      <div className="flex w-full max-w-md items-center gap-2">
        <Input className="font-mono pointer-coarse:h-11" aria-label="The code" placeholder="Code" autoComplete="off" spellCheck={false} value={step.code} disabled={step.sending} onChange={(ev) => step_set(place, { ...step, code: ev.target.value })} />
        <Button type="submit" disabled={step.sending || step.code.trim() === ""}>{step.sending ? "Signing in…" : "Sign in"}</Button>
      </div>
    </form>
  );
}

function left(at: number): string {
  const days = (calendar_day(at) - calendar_day(Date.now())) / DAY;
  return days < 1 ? "today" : days === 1 ? "tomorrow" : "in " + days + " days";
}

function calendar_day(at: number): number {
  const d = new Date(at);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

function said(s: SignInState): string {
  return s.$ === "out" ? "Not signed in."
    : s.$ === "ended" ? "Its sign-in ended" + (s.ended === null ? "." : " " + moment_said(s.ended) + ".")
    : s.ends === null ? "Signed in."
    : soon(s) ? "Its sign-in ends " + left(s.ends) + ", on " + moment_said(s.ends) + "."
    : "Signed in till " + moment_said(s.ends) + ".";
}

function soon(s: SignInState): boolean {
  return s.$ === "in" && s.ends !== null && s.ends - Date.now() <= WEEK;
}

function Account({ line }: { line: Line }): ReactNode {
  const key = key_of(line);
  const due = line.state.$ !== "in" || soon(line.state);
  const [shown] = useState(due);
  useEffect(() => {
    if (line.state.$ !== "in" && useSteps.getState()[key]?.$ === "done") {
      step_set(key, CLOSED);
    }
  }, [line, key]);
  return (
    <Row name={line.label} about={<span className={due ? "flex items-start gap-1.5 text-destructive" : undefined}>{due ? <WarningIcon className="mt-0.75 size-4 shrink-0" weight="fill" /> : null}{said(line.state)}</span>}>
      {shown || due ? <SignIn whose={line} place={key} /> : null}
    </Row>
  );
}

export function SignIns(): ReactNode {
  const [lines, setLines] = useState<Line[] | null>(null);
  const done = useSteps((s) => Object.values(s).filter((step) => step.$ === "done").length);
  useEffect(() => {
    void api("/api/signins").then((got) => setLines(got.ok ? got.data : null));
  }, [done]);
  if (lines === null || lines.length === 0) {
    return null;
  }
  return <Group title="Sign-ins">{lines.map((line) => <Account key={key_of(line)} line={line} />)}</Group>;
}
