import { ArrowSquareOutIcon, CheckCircleIcon } from "@phosphor-icons/react";
import { useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { text_of } from "../../Json.ts";
import type { Line, State, Whose } from "../../SignIns.ts";
import * as View from "../../View.ts";

// where an account's sign-in in the app is, kept by account, so a chat's
// note and Settings show the same one, and a row drawn again keeps it
type Step =
  | { $: "closed" }
  | { $: "starting" }
  | { $: "open"; id: string; url: string; code: string; sending: boolean }
  | { $: "done" }
  | { $: "failed"; why: string };

const CLOSED: Step = { $: "closed" };

const WEEK = 7 * 864e5;

const useSteps = create<Record<string, Step>>(() => ({}));

function key_of(whose: Whose): string {
  return whose.provider + ":" + whose.account;
}

function step_set(key: string, step: Step): void {
  useSteps.setState({ [key]: step });
}

async function start(whose: Whose): Promise<void> {
  const key = key_of(whose);
  step_set(key, { $: "starting" });
  const out = await View.post("/api/signins", whose);
  step_set(key, out.error === undefined ? { $: "open", id: text_of(out.id), url: text_of(out.url), code: "", sending: false } : { $: "failed", why: text_of(out.error) });
}

async function send(key: string, step: Extract<Step, { $: "open" }>): Promise<void> {
  step_set(key, { ...step, sending: true });
  const out = await View.post("/api/signins/code", { id: step.id, code: step.code });
  step_set(key, out.error === undefined ? { $: "done" } : { $: "failed", why: text_of(out.error) });
}

export function useSigning(whose: Whose): boolean {
  return useSteps((s) => (s[key_of(whose)] ?? CLOSED).$ !== "closed");
}

// an account signed in again from here: the provider's page, opened
// apart, shows a code that's pasted back
export function SignIn({ whose }: { whose: Whose }): ReactNode {
  const key = key_of(whose);
  const step = useSteps((s) => s[key] ?? CLOSED);
  if (step.$ === "closed" || step.$ === "starting") {
    return <div className="signin"><button type="button" className="pillbtn small go" disabled={step.$ === "starting"} onClick={() => void start(whose)}>Sign in</button></div>;
  }
  if (step.$ === "done") {
    return <div className="signin"><p className="text-ok" role="status"><CheckCircleIcon size={18} weight="fill" /> Signed in</p></div>;
  }
  if (step.$ === "failed") {
    return (
      <div className="signin">
        <p className="text-bad" role="alert">{step.why}</p>
        <button type="button" className="pillbtn small" onClick={() => void start(whose)}>Try again</button>
      </div>
    );
  }
  return (
    <form className="signin" onSubmit={(ev) => { ev.preventDefault(); void send(key, step); }}>
      <a className="pillbtn small" href={step.url} target="_blank" rel="noreferrer">Open the sign-in page <ArrowSquareOutIcon size={16} /></a>
      <small>Sign in there, then paste the code it shows.</small>
      <div className="flex gap-2">
        <input className="field" aria-label="The code" placeholder="Code" autoComplete="off" spellCheck={false} value={step.code} disabled={step.sending} onChange={(ev) => step_set(key, { ...step, code: ev.target.value })} />
        <button type="submit" className="pillbtn small go" disabled={step.sending || step.code.trim() === ""}>{step.sending ? "Signing in…" : "Sign in"}</button>
      </div>
    </form>
  );
}

function day(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function said(s: State): string {
  return s.$ === "out" ? "Not signed in."
    : s.$ === "ended" ? "Its sign-in ended" + (s.ended === null ? "." : " " + day(s.ended) + ".")
    : s.ends === null ? "Signed in."
    : (soon(s) ? "Its sign-in ends " : "Signed in till ") + day(s.ends) + ".";
}

function soon(s: State): boolean {
  return s.$ === "in" && s.ends !== null && s.ends - Date.now() <= WEEK;
}

// a line of Settings' sign-ins: the sign-in shown once it's off, ended
// or ends within a week, and kept as it's signed in; asked: a reminder's
// tap opened Settings at it
function Account({ line, asked }: { line: Line; asked: boolean }): ReactNode {
  const due = line.state.$ !== "in" || soon(line.state);
  const [shown] = useState(due || asked);
  const at = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (asked) {
      at.current?.scrollIntoView({ block: "center" });
      if ((useSteps.getState()[key_of(line)] ?? CLOSED).$ === "closed") {
        void start(line);
      }
    }
  }, [asked, line]);
  return (
    <div ref={at} className="set">
      <span>{line.label}<small className={due ? "text-bad" : undefined}>{said(line.state)}</small></span>
      {shown || due ? <SignIn whose={line} /> : null}
    </div>
  );
}

// the plans' accounts and their sign-ins, read again as one is signed in
export function SignIns(): ReactNode {
  const [lines, setLines] = useState<Line[] | null>(null);
  const asked = useSearch({ strict: false, select: (s: { signin?: string }) => s.signin });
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
      {lines.map((line) => <Account key={key_of(line)} line={line} asked={asked === key_of(line)} />)}
    </>
  );
}
