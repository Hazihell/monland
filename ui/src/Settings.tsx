import { PlusIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { err_why } from "../../lib/err.ts";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import { api } from "./api.ts";
import { Back } from "./Back.tsx";
import { Addons } from "./Addons.tsx";
import { drafts_delete } from "./draft.ts";
import { Choices, Group, GROUPS, OnOff, Row, swatch, SWATCH, Swatches } from "./Form.tsx";
import { Button, buttonVariants, FieldDescription, FieldError, Textarea } from "./kit/kit.ts";
import { Archived } from "./Mon.tsx";
import { holds, note, signed_out } from "./monland.ts";
import { Owned } from "./Owned.tsx";
import { SignIns } from "./SignIn.tsx";
import { Tokens } from "./Tokens.tsx";
import { ACCENTS, type Theme } from "./colors.ts";
import { prefs_set, usePrefs } from "./prefs.ts";
import { push_state, push_sub, push_turn, type Bell, type Notify } from "./push.ts";
import { Versions } from "./Versions.tsx";

const THEMES: Array<[Theme, string]> = [["system", "Auto"], ["dark", "Dark"], ["light", "Light"]];

const BELL: Record<Notify, string> = {
  off     : "Replies on this device, when Monland isn't open.",
  on      : "Replies on this device, when Monland isn't open.",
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
  if (bell.state === "home") {
    return <Row name="Notifications" about={BELL.home} />;
  }
  return <OnOff name="Notifications" about={BELL[bell.state]} on={bell.state === "on"} disabled={busy || bell.state === "blocked"} turn={turn} />;
}

// the instructions every mon's system prompt carries, saved when left
function Rules(): ReactNode {
  const [text, setText] = useState<string | null | undefined>(undefined);
  const [why, setWhy] = useState("");
  const [saved, setSaved] = useState(0);
  // what the server has, as far as this page knows
  const kept = useRef("");
  useEffect(() => {
    void api("/api/instructions").then((got) => {
      if (got.ok) {
        kept.current = got.data.prompt;
      }
      setText(got.ok ? got.data.prompt : null);
    });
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
      <Group title="Instructions for all mons" about="In every mon's system prompt, from its next turn. Submons don't get them.">
        {text === undefined ? null : text === null ? <FieldDescription>Could not read them. Try again in a moment.</FieldDescription> : (
          <Textarea className="max-h-[50dvh] min-h-36" aria-label="Instructions" value={text} onChange={(ev) => setText(ev.target.value)} onBlur={left} />
        )}
        {why === "" ? null : <FieldError>{why}</FieldError>}
      </Group>
      {text == null ? null : <Versions mon={null} title="Earlier instructions" saved={saved} reverted={(prompt) => { kept.current = prompt; setText(prompt); }} />}
    </>
  );
}

export function Settings(): ReactNode {
  const accent = usePrefs((s) => s.accent);
  const theme = usePrefs((s) => s.theme);
  const out = async () => {
    await push_sub().then((sub) => sub?.unsubscribe()).catch(() => {});
    const done = await post("/api/logout", {});
    if (done.ok !== true) {
      note(text_of(done.error));
      return;
    }
    drafts_delete();
    signed_out();
  };
  return (
    <section className="page">
      <header className="head"><Back to="/" label="Back to your mons" /><h1>Settings</h1></header>
      <div className="scroll">
        <div className={GROUPS}>
          <SignIns />
          <Group title="Accent">
            <Swatches label="Accent" list={ACCENTS} on={accent} pick={(hex) => prefs_set({ accent: hex })} className="sm:grid-cols-9 sm:justify-items-start">
              <label className="grid size-11 place-items-center rounded-full has-focus-visible:ring-3 has-focus-visible:ring-ring/30" data-pressed={ACCENTS.includes(accent) ? undefined : ""}>
                <i className={SWATCH} style={swatch(ACCENTS.includes(accent) ? "conic-gradient(#f55,#fc3,#5d5,#3cf,#75f,#f5a,#f55)" : "#" + accent)} />
                <input type="color" className="sr-only" aria-label="Another color" value={"#" + accent} onChange={(ev) => prefs_set({ accent: ev.target.value.slice(1).toLowerCase() })} />
              </label>
            </Swatches>
          </Group>
          <Group title="Appearance">
            <Choices label="Appearance" list={THEMES} on={theme} pick={(to) => prefs_set({ theme: to })} className="max-w-88" />
          </Group>
          <Group title="This device">
            <Bell />
            <div><Button variant="secondary" size="sm" onClick={() => void out()}>Sign out</Button></div>
          </Group>
          <Group title="Phones and computers" about="A new one opens Monland and shows a code. Let it in here.">
            <div><a href="/auth" className={cn(buttonVariants({ size: "lg" }), "h-11")}><PlusIcon weight="bold" />Add a device</a></div>
          </Group>
          <Rules />
          <Archived />
          <Addons />
          <Tokens />
          <Owned />
        </div>
      </div>
    </section>
  );
}
