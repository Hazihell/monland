import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { err_why } from "../../lib/err.ts";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import { Archived, Set } from "./Mon.tsx";
import { Back } from "./Back.tsx";
import { holds, note, signed_out } from "./Monhive.ts";
import { Owned } from "./Owned.tsx";
import { SignIns } from "./SignIn.tsx";
import { Tokens } from "./Tokens.tsx";
import { ACCENTS, prefs_set, usePrefs, type Theme } from "./Prefs.ts";
import { push_state, push_sub, push_turn, type Bell, type Notify } from "./Push.ts";
import { Versions } from "./Versions.tsx";

type Swatch = CSSProperties & { "--s": string };

const THEMES: Array<[Theme, string]> = [["system", "Auto"], ["dark", "Dark"], ["light", "Light"]];

const BELL: Record<Notify, string> = {
  off     : "Replies on this device, when Monhive isn't open.",
  on      : "Replies on this device, when Monhive isn't open.",
  blocked : "Blocked in this browser's settings for this site.",
  home    : "On iPhone and iPad: Share, then Add to Home Screen, and open it from there.",
};

// this device's notifications, turned on and off here
function Bell(): ReactNode {
  const [bell, setBell] = useState<Bell | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void push_state().catch(() => null).then(setBell);
  }, []);
  if (bell === null) {
    return null;
  }
  const push = bell.push;
  const turn = () => {
    if (push === null) {
      return;
    }
    const what = bell.state === "on" ? "off" : "on";
    setBusy(true);
    void push_turn(what === "on", push).then((out) => note(out.error === undefined ? "Notifications are " + what + "." : "Could not turn notifications " + what + ": " + text_of(out.error)), (err: unknown) => note("Could not turn notifications " + what + ": " + err_why(err))).then(push_state).catch(() => null).then((next) => {
      setBell(next);
      setBusy(false);
    });
  };
  return (
    <label className="set">
      <span>Notifications<small>{BELL[bell.state]}</small></span>
      {bell.state === "home" ? null : <input type="checkbox" role="switch" className="switch" checked={bell.state === "on"} disabled={busy || bell.state === "blocked"} onChange={turn} />}
    </label>
  );
}

// the instructions every mon's system prompt carries, saved when left
function Rules(): ReactNode {
  const [text, setText] = useState<string | null | undefined>(undefined);
  const [why, setWhy] = useState("");
  const [saved, setSaved] = useState(0);
  // what the server has, as far as this page knows
  const kept = useRef("");
  useEffect(() => {
    void fetch("/api/instructions").then((res) => (res.ok ? res.json() as Promise<{ prompt: string }> : Promise.reject(new Error("HTTP " + res.status)))).then((got) => {
      kept.current = got.prompt;
      setText(got.prompt);
    }, () => setText(null));
  }, []);
  const left = () => {
    if (text == null || text === kept.current) {
      return;
    }
    holds("instructions", true);
    void post("/api/instructions", { prompt: text }).then((out) => {
      setWhy(out.error === undefined ? "" : text_of(out.error));
      if (out.error === undefined) {
        kept.current = text;
        setSaved((n) => n + 1);
      }
    }).finally(() => holds("instructions", false));
  };
  return (
    <>
      <h2 className="label">Instructions for all mons</h2>
      {text === undefined ? null : text === null ? <p className="lede">Could not read them. Try again in a moment.</p> : (
        <>
          <Set about="In every mon's system prompt, from its next turn. Submons don't get them.">
            <textarea className="field" aria-label="Instructions" rows={6} value={text} onChange={(ev) => setText(ev.target.value)} onBlur={left} />
          </Set>
          {why === "" ? null : <p className="px-5.5 pt-3 text-[0.9375rem] text-bad" role="alert">{why}</p>}
          <Versions url="/api/instructions" title="Earlier instructions" saved={saved} reverted={(prompt) => { kept.current = prompt; setText(prompt); }} />
        </>
      )}
    </>
  );
}

export function Settings(): ReactNode {
  const accent = usePrefs((s) => s.accent);
  const theme = usePrefs((s) => s.theme);
  const out = async () => {
    await push_sub().then((sub) => sub?.unsubscribe()).catch(() => {});
    await post("/api/logout", {});
    signed_out();
  };
  return (
    <section className="page settings">
      <header className="head"><Back to="/" label="Back to your mons" /><h1>Settings</h1></header>
      <div className="scroll">
        <SignIns />
        <h2 className="label">Accent</h2>
        <div className="swatches">
          {ACCENTS.map((hex) => (
            <button key={hex} type="button" aria-label={"Accent #" + hex} aria-pressed={hex === accent} onClick={() => prefs_set({ accent: hex })}><i style={{ "--s": "#" + hex } as Swatch} /></button>
          ))}
          <label aria-label="Another color" aria-pressed={!ACCENTS.includes(accent)}>
            <i style={{ "--s": ACCENTS.includes(accent) ? "conic-gradient(#f55,#fc3,#5d5,#3cf,#75f,#f5a,#f55)" : "#" + accent } as Swatch} />
            <input type="color" className="sr-only" value={"#" + accent} onChange={(ev) => prefs_set({ accent: ev.target.value.slice(1).toLowerCase() })} />
          </label>
        </div>
        <h2 className="label">Appearance</h2>
        <div className="seg gl mx-5.5">
          {THEMES.map(([value, text]) => <button key={value} type="button" aria-pressed={value === theme} onClick={() => prefs_set({ theme: value })}>{text}</button>)}
        </div>
        <h2 className="label">This device</h2>
        <Bell />
        <div className="px-5.5 pt-4"><button type="button" className="pillbtn small" onClick={() => void out()}>Sign out</button></div>
        <Rules />
        <Archived />
        <Tokens />
        <Owned />
      </div>
    </section>
  );
}
