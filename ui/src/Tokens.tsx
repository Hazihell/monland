import { KeyIcon } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { text_of } from "../../Json.ts";
import type { Listed as Row } from "../../Token.ts";
import * as View from "../../View.ts";
import { note, useMontroop } from "./Montroop.ts";

function day(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

// the tokens scripts sign in with, each acting as one mon: listed, made
// (shown once, to copy) and revoked
export function Tokens(): ReactNode {
  const team = useMontroop((s) => s.team);
  const mons = team.filter((m) => m.archived === 0);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [mon, setMon] = useState("");
  const [name, setName] = useState("");
  const [made, setMade] = useState<{ name: string; secret: string } | null>(null);
  const load = () => void fetch("/api/tokens").then((res) => (res.ok ? (res.json() as Promise<Row[]>) : null), () => null).then(setRows);
  useEffect(load, []);
  const make = async () => {
    const out = await View.post("/api/tokens", { agent: mon || mons[0]?.id || "", name });
    if (out.error !== undefined) {
      note(text_of(out.error));
      return;
    }
    setMade({ name: text_of(out.name), secret: text_of(out.secret) });
    setName("");
    load();
  };
  const revoke = async (t: Row) => {
    if (!confirm("Revoke " + t.name + "? A script that signs in with it stops working.")) {
      return;
    }
    const out = await View.post("/api/tokens/" + t.id + "/revoke", {});
    note(out.error === undefined ? t.name + " is revoked." : text_of(out.error));
    load();
  };
  const copy = (secret: string) => void navigator.clipboard.writeText(secret).then(() => note("Copied."), () => note("Could not copy: select it and copy it."));
  if (rows === null) {
    return null;
  }
  return (
    <>
      <h2 className="label">Scripts</h2>
      <p className="lede">A token lets a script act as one mon: message it, notify you and start its submons, with <code>troop message</code>, <code>troop notify</code> and <code>troop subagent</code>, signed in as <code>TROOP_TOKEN</code>. A mon's run timers get tokens of their own.</p>
      {rows.map((t) => (
        <div key={t.id} className="item">
          <KeyIcon size={20} className="mx-1.5 my-0 self-center" />
          <p><span className="font-semibold">{t.name}</span><small>as {t.mon} <span className="whitespace-nowrap">· made {day(t.made)}</span> <span className="whitespace-nowrap">· {t.used === 0 ? "never used" : "last used " + day(t.used)}</span></small></p>
          <button type="button" className="pillbtn small" onClick={() => void revoke(t)}>Revoke</button>
        </div>
      ))}
      {made === null ? null : (
        <div className="set">
          <span>{made.name}<small>Copy it now: it isn't shown again.</small></span>
          <input className="field font-mono text-[0.8125rem]" readOnly value={made.secret} aria-label="The new token" onFocus={(ev) => ev.target.select()} />
          <div className="flex gap-2">
            <button type="button" className="pillbtn small" onClick={() => copy(made.secret)}>Copy</button>
            <button type="button" className="pillbtn small" onClick={() => setMade(null)}>Done</button>
          </div>
        </div>
      )}
      <form className="set" onSubmit={(ev) => { ev.preventDefault(); void make(); }}>
        <span>New token<small>The mon it acts as, and a name for what uses it.</small></span>
        <select className="field" aria-label="Its mon" value={mon || mons[0]?.id || ""} onChange={(ev) => setMon(ev.target.value)}>
          {mons.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <input className="field" aria-label="Its name" placeholder="Name, such as backup-check" maxLength={40} value={name} onChange={(ev) => setName(ev.target.value)} />
        <div><button type="submit" className="pillbtn small" disabled={mons.length === 0}>Make a token</button></div>
      </form>
    </>
  );
}
