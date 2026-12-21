import { ArrowSquareOutIcon, CheckCircleIcon, WarningIcon } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { create } from "zustand";
import { text_of } from "../../lib/json.ts";
import type { Whose, SignInState } from "../../protocol/model.ts";
import type { Line } from "../../features/providers/providers.ts";
import { post } from "../../lib/post.ts";

type Step =
  | { $: "closed" }
  | { $: "starting" }
  | { $: "open"; id: string; url: string; code: string; sending: boolean }
  | { $: "done" }
  | { $: "failed"; why: string };

const CLOSED: Step = { $: "closed" };

const DAY = 864e5;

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
    return <div className="signin"><button type="button" className="pillbtn small go" disabled={step.$ === "starting"} onClick={() => void start(whose, place)}>Sign in</button></div>;
  }
  if (step.$ === "done") {
    return <div className="signin"><p className="text-ok" role="status"><CheckCircleIcon size={18} weight="fill" /> Signed in</p></div>;
  }
  if (step.$ === "failed") {
    return (
      <div className="signin">
        <p className="text-bad" role="alert">{step.why}</p>
        <button type="button" className="pillbtn small" onClick={() => void start(whose, place)}>Try again</button>
      </div>
    );
  }
  return (
    <form className="signin" onSubmit={(ev) => { ev.preventDefault(); void send(place, step); }}>
      <a className="pillbtn small" href={step.url} target="_blank" rel="noreferrer">Open the sign-in page <ArrowSquareOutIcon size={16} /></a>
      <small>Sign in there, then paste the code it shows.</small>
      <div className="flex gap-2">
        <input className="field" aria-label="The code" placeholder="Code" autoComplete="off" spellCheck={false} value={step.code} disabled={step.sending} onChange={(ev) => step_set(place, { ...step, code: ev.target.value })} />
        <button type="submit" className="pillbtn small go" disabled={step.sending || step.code.trim() === ""}>{step.sending ? "Signing in…" : "Sign in"}</button>
      </div>
    </form>
  );
}

function when(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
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
    : s.$ === "ended" ? "Its sign-in ended" + (s.ended === null ? "." : " " + when(s.ended) + ".")
    : s.ends === null ? "Signed in."
    : soon(s) ? "Its sign-in ends " + left(s.ends) + ", on " + when(s.ends) + "."
    : "Signed in till " + when(s.ends) + ".";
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
    <div className="set">
      <span>{line.label}<small className={due ? "text-bad warn" : undefined}>{due ? <WarningIcon size={16} weight="fill" /> : null}{said(line.state)}</small></span>
      {shown || due ? <SignIn whose={line} place={key} /> : null}
    </div>
  );
}

export function SignIns(): ReactNode {
  const [lines, setLines] = useState<Line[] | null>(null);
  const done = useSteps((s) => Object.values(s).filter((step) => step.$ === "done").length);
  useEffect(() => {
    void fetch("/api/signins").then((res) => (res.ok ? (res.json() as Promise<Line[]>) : null), () => null).then(setLines);
  }, [done]);
  if (lines === null || lines.length === 0) {
    return null;
  }
  return (
    <>
      <h2 className="label">Sign-ins</h2>
      {lines.map((line) => <Account key={key_of(line)} line={line} />)}
    </>
  );
}
