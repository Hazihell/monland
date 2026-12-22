import { ArrowDownIcon, ArrowUpIcon, CaretDownIcon, XIcon } from "@phosphor-icons/react";
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { create } from "zustand";
import { err_why } from "../../lib/err.ts";
import { is_vendor, Pick, VENDORS, type Choice, type Shown, type Vendor } from "../../lib/pick.ts";
import { clock } from "../../lib/time.ts";
import type { KeyRow as Key, ListedRow, SettingRow as Row, SettingsPage as Page } from "../../protocol/app.ts";
import { api, failure, posting } from "./api.ts";
import { holds, note } from "./monhive.ts";

// the server's settings as it last gave them, and over them what was
// changed here and isn't saved yet; bad: what it refused, by setting
type Draft = {
  page  : { $: "loading" } | { $: "failed" } | { $: "ready"; page: Page };
  set   : Record<string, string>;
  lists : Record<string, string[]>;
  keys  : Record<string, string>;
  unset : string[];
  profs : Array<[string, string[]]> | null;
  bad   : Record<string, string>;
};

const CLEAN = { set: {}, lists: {}, keys: {}, unset: [], profs: null, bad: {} };

const useSet = create<Draft>(() => ({ page: { $: "loading" }, ...CLEAN }));

const SETTING: Record<string, [string, string]> = {
  default_model     : ["Default model", "For chats that haven't picked one."],
  summary_model     : ["Summary model", "Writes the memory's summaries."],
  thinking          : ["Show thinking", "The model's thinking, in the chat."],
  summary_context   : ["Summary context", "KB of chat each summary sees (1–128)."],
  archive_days      : ["Archive done submons", "Days a done submon whose work is pushed stays before it's archived (0: never)."],
  worktree_days     : ["Remove old worktrees", "Days a clean, pushed worktree in a mon's scratch folder stays before the weekly sweep removes it (0: never)."],
};

const RANGE: Record<string, { min: number; max?: number }> = {
  summary_context   : { min: 1, max: 128 },
  archive_days      : { min: 0 },
  worktree_days     : { min: 0 },
};

const KEYS: Record<string, [string, string]> = {
  anthropic : ["Anthropic key", "For claude-api."],
  openai    : ["OpenAI key", "For openai-api and dictation."],
};

const VENDOR_KEY: Record<string, string> = { "claude-api": "anthropic", "openai-api": "openai" };

const GROUPS: Array<[string, string[]]> = [
  ["Chat", ["thinking"]],
  ["Models", ["vendors", "lists", "hidden_models", "default_model", "summary_model", "summary_context"]],
  ["Cleanup", ["archive_days", "worktree_days"]],
];

const SAVED = ["thinking", "vendors", "hidden_models", "default_model", "summary_model", "summary_context", "archive_days", "worktree_days"];

const OFFERED = ["vendors", "hidden_models"];
const REFUSED_OVER: Partial<Record<string, string[]>> = { default_model: [...OFFERED, "profiles"], summary_model: [...OFFERED, "profiles"], profiles: OFFERED };

function list(text: string): string[] {
  return text.split(",").map((x) => x.trim()).filter((x) => x !== "");
}

// null when the same set: the order kept is the saved one's
function list_changed(was: string[], now: string[]): string[] | null {
  const same = was.length === now.length && was.every((x) => now.includes(x)) && now.every((x) => was.includes(x));
  return same ? null : [...was.filter((x) => now.includes(x)), ...now.filter((x) => !was.includes(x))];
}

function page_of(s: Draft): Page | null {
  return s.page.$ === "ready" ? s.page.page : null;
}

function row_of(s: Draft, key: string): Row | undefined {
  return page_of(s)?.settings.find((r) => r.key === key);
}

function value_of(s: Draft, key: string): string {
  return s.unset.includes(key) ? row_of(s, key)?.def ?? "" : s.set[key] ?? row_of(s, key)?.value ?? "";
}

function listed(s: Draft, key: string): string[] {
  return s.unset.includes(key) ? list(row_of(s, key)?.def ?? "") : s.lists[key] ?? list(row_of(s, key)?.value ?? "");
}

function profs_of(s: Draft): Array<[string, string[]]> {
  return s.profs ?? Object.entries(page_of(s)?.profiles ?? {}).map(([name, models]): [string, string[]] => [name, [...models]]);
}

let CHAIN = Promise.resolve();

// one save at a time, each of what is changed by then
function soon(): void {
  holds("settings", true);
  const last: Promise<void> = CHAIN.then(save).catch((err: unknown) => note(err_why(err))).then(() => holds("settings", CHAIN !== last));
  CHAIN = last;
}

// a profile still being made (no name or no model yet) holds the profiles' save
function making(s: Draft): boolean {
  return s.profs?.some(([name, models]) => name.trim() === "" || models.length === 0) ?? false;
}

function still_bad(s: Draft, changed: string[]): Draft["bad"] {
  const sent = making(s) ? changed.filter((k) => k !== "profiles") : changed;
  return Object.fromEntries(Object.entries(s.bad).filter(([k]) => !changed.includes(k) && !(REFUSED_OVER[k] ?? []).some((x) => sent.includes(x))));
}

function changed(was: Draft, now: Draft): string[] {
  const differ = (a: Record<string, unknown>, b: Record<string, unknown>) => Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]);
  const reset = [...was.unset, ...now.unset].filter((k) => was.unset.includes(k) !== now.unset.includes(k));
  return [...reset, ...differ(was.set, now.set), ...differ(was.lists, now.lists), ...differ(was.keys, now.keys).map((k) => "key." + k), ...(was.profs === now.profs ? [] : ["profiles"])];
}

function change(to: Partial<Draft>, now = false): void {
  const s = useSet.getState();
  const next = { ...s, ...to };
  const keys = changed(s, next);
  useSet.setState({ ...next, bad: still_bad(next, keys), unset: s.unset.filter((k) => !keys.includes(k)) });
  if (now) {
    soon();
  }
}

async function save(): Promise<void> {
  const s = useSet.getState();
  const page = page_of(s);
  if (page === null) {
    return;
  }
  const set: Record<string, string | null> = {};
  const keys: Record<string, string | null> = {};
  for (const r of page.settings.filter((x) => SAVED.includes(x.key) && x.web && x.from !== "env" && !(x.key in s.bad))) {
    const lists = r.key === "vendors" || r.key === "hidden_models";
    const now = lists ? (s.lists[r.key] === undefined ? r.value : list_changed(list(r.value), s.lists[r.key])?.join(",") ?? r.value) : s.set[r.key]?.trim() ?? r.value;
    if (s.unset.includes(r.key)) {
      set[r.key] = null;
    } else if (now !== r.value) {
      set[r.key] = now;
    }
  }
  for (const k of page.keys.filter((x) => !("key." + x.name in s.bad))) {
    const typed = s.keys[k.name]?.trim() ?? "";
    if (s.unset.includes("key." + k.name)) {
      keys[k.name] = null;
    } else if (typed !== "") {
      keys[k.name] = typed;
    }
  }
  let profiles: Record<string, string[]> | undefined;
  if (page.profiles !== null && s.profs !== null && !("profiles" in s.bad)) {
    const now = s.profs.map(([name, models]): [string, string[]] => [name.trim(), models]);
    const all = now.map(([name]) => name);
    const twice = all.some((name, k) => name !== "" && all.indexOf(name) !== k);
    if (twice) {
      useSet.setState({ bad: { ...s.bad, profiles: "Two profiles have the same name." } });
    }
    profiles = making(s) || twice || JSON.stringify(Object.fromEntries(now)) === JSON.stringify(page.profiles) ? undefined : Object.fromEntries(now);
  }
  const sent = [...Object.keys(set), ...Object.keys(keys).map((k) => "key." + k), ...(profiles === undefined ? [] : ["profiles"])];
  if (sent.length === 0) {
    return;
  }
  const got = await api("/api/settings", { init: posting({ version: page.version, set, keys, profiles }) });
  const t = useSet.getState();
  if (!got.ok) {
    if (got.refused === null) {
      note(failure(got));
      return;
    }
    useSet.setState({ bad: still_bad({ ...t, bad: { ...t.bad, [got.refused]: failure(got) } }, changed(s, t)) });
    if (sent.length > 1 && sent.includes(got.refused)) {
      soon();
    }
    return;
  }
  // what was refused before, or changed since this save was sent, stays as it was left
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  useSet.setState({
    page  : { $: "ready", page: got.data },
    set   : Object.fromEntries(Object.entries(t.set).filter(([k, x]) => k in s.bad || x !== s.set[k])),
    lists : Object.fromEntries(Object.entries(t.lists).filter(([k, x]) => k in s.bad || !same(x, s.lists[k]))),
    keys  : Object.fromEntries(Object.entries(t.keys).filter(([k, x]) => "key." + k in s.bad || x !== s.keys[k])),
    unset : t.unset.filter((k) => k in s.bad || !s.unset.includes(k)),
    profs : profiles !== undefined && same(t.profs, s.profs) ? null : t.profs,
  });
}

function Err({ at }: { at: string }): ReactNode {
  const why = useSet((s) => s.bad[at]);
  return why === undefined ? null : <p className="text-[0.875rem] text-bad" role="alert">{why}</p>;
}

// back to the default, for a setting that isn't on it
function Reset({ keys, what, text = "Reset" }: { keys: string[]; what: string; text?: string }): ReactNode {
  return <button type="button" className="pillbtn small end" aria-label={text + " " + what} onClick={() => { useSet.setState((s) => ({ unset: [...new Set([...s.unset, ...keys])], bad: still_bad(s, keys), set: Object.fromEntries(Object.entries(s.set).filter(([k]) => !keys.includes(k))), lists: Object.fromEntries(Object.entries(s.lists).filter(([k]) => !keys.includes(k))) })); soon(); }}>{text}</button>;
}

async function models_load(init?: RequestInit): Promise<void> {
  const got = await api("/api/models", { init });
  if (!got.ok) {
    note(failure(got));
    return;
  }
  useSet.setState((s) => (s.page.$ === "ready" ? { page: { $: "ready", page: { ...s.page.page, models: got.data } } } : {}));
}

function offer_of(s: Draft): Shown {
  return { listed: page_of(s)?.models.offer.listed ?? {}, hidden: listed(s, "hidden_models") };
}

function flip(s: Draft, key: "vendors" | "hidden_models", x: string, on: boolean): void {
  const all = listed(s, key);
  change({ lists: { ...s.lists, [key]: on ? [...all, x] : all.filter((y) => y !== x) } }, true);
}

function Vendors(): ReactNode {
  const s = useSet();
  const vendors = listed(s, "vendors");
  const keyless = vendors.filter((v) => {
    const key = page_of(s)?.keys.find((k) => k.name === VENDOR_KEY[v]);
    return key !== undefined && (key.from === "default" || s.unset.includes("key." + key.name)) && (s.keys[key.name] ?? "").trim() === "";
  });
  return (
    <div className="set">
      <span>Vendors<small>Whose models chats can pick from.</small></span>
      <div className="vendors">
        {VENDORS.toSorted().map((v) => <label key={v} className="opt"><input type="checkbox" checked={vendors.includes(v)} onChange={(ev) => flip(s, "vendors", v, ev.target.checked)} /> {v}</label>)}
      </div>
      {keyless.length === 0 ? null : <p className="text-[0.875rem] text-bad">{keyless.join(" and ") + (keyless.length === 1 ? " has" : " have") + " no key set: its calls will fail till one is."}</p>}
      {row_of(s, "vendors")?.from === "file" ? <Reset keys={["vendors"]} what="Vendors" /> : null}
      <Err at="vendors" />
    </div>
  );
}

function list_state({ at, error, reading, models }: ListedRow): string {
  const has = models.length + (models.length === 1 ? " model" : " models");
  if (reading) {
    return "Reading its list…";
  }
  if (error !== null) {
    return "Couldn't be listed: " + error.replace(/\.$/, "") + "." + (at === null ? "" : " Still using the " + has + " read " + clock(at) + ".");
  }
  return at === null ? "Not listed: no sign-in or key." : has + ", read " + clock(at);
}

function Lists(): ReactNode {
  const lists = useSet((s) => page_of(s)?.models.lists) ?? [];
  const [asked, setAsked] = useState(false);
  const reading = lists.some((l) => l.reading);
  useEffect(() => {
    if (!reading) {
      return undefined;
    }
    const timer = setInterval(() => void models_load(), 1000);
    return () => clearInterval(timer);
  }, [reading]);
  const refresh = () => {
    if (!asked) {
      setAsked(true);
      void models_load(posting({})).finally(() => setAsked(false));
    }
  };
  return (
    <div className="set">
      <span>Model lists<small>Read daily, and when a sign-in, a key or an installed CLI changes.</small></span>
      <button type="button" className="pillbtn small end" onClick={refresh}>{asked ? "Refreshing…" : "Refresh"}</button>
      <div className="lists">
        {lists.map((l) => (
          <details key={l.vendor + "/" + l.account}>
            <summary>
              <span>{l.vendor}{lists.filter((x) => x.vendor === l.vendor).length > 1 ? ", " + l.account : ""}<small className={l.error !== null && !l.reading ? "text-bad" : undefined}>{list_state(l)}</small></span>
              <CaretDownIcon size={14} weight="bold" />
            </summary>
            <p>{[...Object.keys(l.latest).map((family) => Pick.title({ vendor: l.vendor, model: { $: "latest", family } }, { listed: { [l.vendor]: l } })), ...l.models.map((m) => Pick.said({ vendor: l.vendor, model: Pick.exact(m) }, { listed: { [l.vendor]: l } }))].map((x) => <span key={x}>{x}</span>)}</p>
          </details>
        ))}
      </div>
    </div>
  );
}

function Chooser({ label, verb, groups, onPick }: { label: string; verb: string; groups: Array<[string, Array<[string, string]>]>; onPick: (x: string) => void }): ReactNode {
  const select = useRef<HTMLSelectElement>(null);
  const [chosen, setChosen] = useState("");
  const x = groups.some(([, all]) => all.some(([value]) => value === chosen)) ? chosen : "";
  return (
    <div className="flex items-center gap-2">
      <select ref={select} className="field" aria-label={label} value={x} onChange={(ev) => setChosen(ev.target.value)}>
        <option value="">{label}</option>
        {groups.map(([name, all]) => <optgroup key={name} label={name}>{all.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</optgroup>)}
      </select>
      <button type="button" className="pillbtn small" disabled={x === ""} onClick={() => { onPick(x); setChosen(""); select.current?.focus(); }}>{verb}</button>
    </div>
  );
}

function Hidden(): ReactNode {
  const s = useSet();
  const offer = offer_of(s);
  const lister = (x: string) => VENDORS.filter((v) => Pick.at(x, offer.listed[v]?.models ?? []) !== undefined);
  const named = (x: string) => (lister(x).length === 0 ? x : Pick.said({ vendor: lister(x)[0], model: { $: "exact", label: x } }, offer));
  const left = new Set(Pick.models(VENDORS, offer).flatMap(([, model]) => (model.$ === "exact" ? [model.label] : [])));
  const groups = Map.groupBy(left, (x) => lister(x).join(", "));
  const row = useRef<HTMLDivElement>(null);
  // the button pressed, or the select, may be gone with it
  const put = (x: string, hide: boolean) => {
    const at = offer.hidden.indexOf(x);
    flushSync(() => flip(s, "hidden_models", x, hide));
    const select = row.current?.querySelector("select");
    const shows = [...row.current?.querySelectorAll<HTMLElement>("li button") ?? []];
    const next = hide ? select ?? shows.at(-1) : shows[at] ?? shows.at(-1) ?? select;
    next?.focus();
  };
  return (
    <div ref={row} className="set">
      <span>Hidden models<small>Every model listed is offered, new ones too, but for these.</small></span>
      {offer.hidden.length === 0 ? null : (
        <ul className="hidden-models">
          {offer.hidden.map((x) => (
            <li key={x}>
              <span>{named(x)} <small>{lister(x).join(", ") || "not listed now"}</small></span>
              <button type="button" className="pillbtn small" aria-label={"Show " + named(x)} onClick={() => put(x, false)}>Show</button>
            </li>
          ))}
        </ul>
      )}
      {groups.size === 0 ? null : <Chooser label="Hide a model" verb="Hide" groups={[...groups].map(([vendors, models]) => [vendors, models.map((x) => [x, named(x)])])} onPick={(x) => put(x, true)} />}
      <Err at="hidden_models" />
    </div>
  );
}

function titled(pick: { vendor: Vendor; model: Choice }, offer: Shown): string {
  const why = Pick.note(pick, offer);
  return Pick.title(pick, offer) + (why === null ? "" : " (" + why + ")");
}

// a model as its vendor (or a profile), model, effort and speed
function Picked({ at }: { at: string }): ReactNode {
  const s = useSet();
  const id = useId();
  const r = row_of(s, at);
  const vendors = listed(s, "vendors");
  const offer = offer_of(s);
  const profiles = profs_of(s).map(([name]) => name.trim()).filter((name) => name !== "");
  const { vendor, model = "", effort = "", speed = "" } = Pick.fields(value_of(s, at));
  const pick = is_vendor(vendor) && !profiles.includes(vendor) ? Pick.of({ vendor, model, effort, speed }) : null;
  const put = (to: Partial<Record<"vendor" | "model" | "effort" | "speed", string>>, now = true) => {
    const next = { vendor, model, effort, speed, ...to };
    change({ set: { ...s.set, [at]: to.vendor === undefined && to.model === undefined ? Pick.text(next) : Pick.mend(next, offer, profiles) } }, now);
  };
  const choose = (field: "Vendor" | "Model" | "Effort" | "Speed", on: string, all: Array<[string, string]>, gone: string, to: (x: string) => void) => (
    <select className="field" aria-label={field} value={on} onChange={(ev) => to(ev.target.value)}>
      {all.some(([x]) => x === on) ? null : <option value={on}>{gone}</option>}
      {all.map(([x, text]) => <option key={x} value={x}>{text}</option>)}
    </select>
  );
  const plain = (all: string[]) => all.map((x): [string, string] => [x, x]);
  const levels = pick === null ? null : Pick.levels(pick, offer);
  return (
    <div className="set">
      <span>{SETTING[at][0]}<small>{SETTING[at][1]}</small></span>
      <div className="four">
        {choose("Vendor", vendor, plain([...VENDORS.filter((v) => vendors.includes(v)), ...profiles]), vendor === "" ? "None" : vendor + " (not offered)", (x) => put({ vendor: x }))}
        {pick === null || levels === null ? null : (
          <>
            {choose("Model", Pick.full(pick, offer), Pick.models([pick.vendor], offer).map(([v, m]) => [Pick.name({ model: m }), Pick.title({ vendor: v, model: m }, offer)]), titled(pick, offer), (x) => put({ model: x }))}
            {levels.told
              ? levels.levels.length === 0 ? null : choose("Effort", effort, [["", "Default"], ...plain(levels.levels)], effort + " (not offered)", (x) => put({ effort: x }))
              : (
                <>
                  <input className="field" aria-label="Effort" list={id} placeholder="Default effort" autoComplete="off" autoCapitalize="off" spellCheck={false} value={effort} onChange={(ev) => put({ effort: Pick.effort_text(ev.target.value) }, false)} onBlur={() => (effort.toLowerCase() === "default" ? put({ effort: "" }) : soon())} />
                  <datalist id={id}>{levels.levels.map((x) => <option key={x} value={x} />)}</datalist>
                </>
              )}
            {choose("Speed", speed, plain(Pick.speeds(pick, offer)), speed + " (not offered)", (x) => put({ speed: x }))}
          </>
        )}
      </div>
      {r?.from === "file" ? <Reset keys={[at]} what={SETTING[at][0]} /> : null}
      <Err at={at} />
    </div>
  );
}

function Plain({ at }: { at: string }): ReactNode {
  const s = useSet();
  const r = row_of(s, at);
  const [name, about] = SETTING[at] ?? [at, ""];
  if (at === "thinking") {
    return (
      <label className="set">
        <span>{name}<small>{about}</small></span>
        <input type="checkbox" role="switch" className="switch" checked={value_of(s, at) === "on"} onChange={(ev) => change({ set: { ...s.set, [at]: ev.target.checked ? "on" : "off" } }, true)} />
        <Err at={at} />
      </label>
    );
  }
  return (
    <label className="set">
      <span>{name}<small>{about}</small></span>
      <input className="field" type="number" inputMode="numeric" {...RANGE[at]} step={1} value={value_of(s, at)} placeholder={r?.def} onChange={(ev) => change({ set: { ...s.set, [at]: ev.target.value } })} onBlur={soon} />
      {r?.from === "file" ? <Reset keys={[at]} what={name} /> : null}
      <Err at={at} />
    </label>
  );
}

// a profile: a name for a list of models, the next tried when one is out
function Profiles(): ReactNode {
  const s = useSet();
  const profs = profs_of(s);
  const offer = offer_of(s);
  const offered = Pick.models(VENDORS.filter((v) => listed(s, "vendors").includes(v)), offer);
  const put = (next: Array<[string, string[]]>, now = true) => change({ profs: next }, now);
  const edit = (i: number, to: (models: string[]) => string[]) => put(profs.map(([name, models], k): [string, string[]] => [name, k === i ? to([...models]) : models]));
  const renamed = (i: number, to: string) => {
    const was = profs[i][0].trim();
    const set = Object.fromEntries(["default_model", "summary_model"].filter((k) => was !== "" && to.trim() !== "" && value_of(s, k) === was).map((k) => [k, to.trim()]));
    change({ profs: profs.map(([name, models], k): [string, string[]] => [k === i ? to : name, models]), set: { ...s.set, ...set } });
  };
  return (
    <div className="set">
      <span><small>Falls back to the next model when one is out.</small></span>
      {profs.map(([name, models], i) => {
        const ranks = models.map((text) => {
          const { vendor, model = "", ...more } = Pick.fields(text);
          const pick = is_vendor(vendor) ? Pick.of({ vendor, model, effort: "", speed: "" }) : null;
          return { ...more, text, vendor, key: pick === null ? text : Pick.key(pick, offer), label: pick === null ? text : titled(pick, offer) };
        });
        const left = offered.filter(([vendor, model]) => !ranks.some((r) => r.key === Pick.key({ vendor, model }, offer)));
        return (
          <div key={i} className="prof">
            <div className="flex gap-2">
              <input className="field" value={name} aria-label="Name" placeholder="The profile's name" maxLength={60} spellCheck={false} autoCapitalize="off" onChange={(ev) => renamed(i, ev.target.value)} onBlur={soon} />
              <button type="button" className="pillbtn small text-bad" onClick={() => put(profs.filter((_, k) => k !== i))}>Delete</button>
            </div>
            <ol>
              {ranks.map(({ text, vendor, label, effort, speed }, j) => (
                <li key={text}>
                  <span>{label} <small>{[effort, speed, vendor].filter((x) => x !== undefined).join(" · ")}</small></span>
                  <button type="button" aria-label={"Move " + label + " up"} disabled={j === 0} onClick={() => edit(i, (l) => { [l[j - 1], l[j]] = [l[j], l[j - 1]]; return l; })}><ArrowUpIcon size={16} weight="bold" /></button>
                  <button type="button" aria-label={"Move " + label + " down"} disabled={j === models.length - 1} onClick={() => edit(i, (l) => { [l[j + 1], l[j]] = [l[j], l[j + 1]]; return l; })}><ArrowDownIcon size={16} weight="bold" /></button>
                  <button type="button" aria-label={"Remove " + label} onClick={() => edit(i, (l) => l.filter((_, k) => k !== j))}><XIcon size={16} weight="bold" /></button>
                </li>
              ))}
            </ol>
            {left.length === 0 ? null : <Chooser key={name} label="Add model" verb="Add" groups={[...Map.groupBy(left, ([v]) => v)].map(([v, all]) => [v, all.map(([, model]) => [Pick.key({ vendor: v, model }, offer), Pick.title({ vendor: v, model }, offer)])])} onPick={(x) => edit(i, (l) => [...l, x])} />}
          </div>
        );
      })}
      <button type="button" className="pillbtn small justify-self-start" onClick={() => put([...profs, ["", []]], false)}>Add profile</button>
      <Err at="profiles" />
    </div>
  );
}

function Secret({ k }: { k: Key }): ReactNode {
  const s = useSet();
  const [name, about] = KEYS[k.name] ?? [k.name, ""];
  return (
    <label className="set">
      <span>{name}<small>{about}</small></span>
      <input className="field" type="password" autoComplete="new-password" placeholder="Paste a new key to set it" spellCheck={false} autoCapitalize="off" value={s.keys[k.name] ?? ""} onChange={(ev) => change({ keys: { ...s.keys, [k.name]: ev.target.value } })} onBlur={soon} />
      <small>{k.from === "file" ? <>Set{k.tail === "" ? "" : <>, ending in <code>{k.tail}</code></>}.</> : "Not set"}</small>
      {k.from === "file" && !s.unset.includes("key." + k.name) ? <Reset keys={["key." + k.name]} what={name} text="Remove" /> : null}
      <Err at={"key." + k.name} />
    </label>
  );
}

// the server's settings, each saved as it's changed
export function Owned(): ReactNode {
  const held = useSet((s) => s.page);
  const load = () => void api("/api/settings").then((got) => useSet.setState({ page: got.ok ? { $: "ready", page: got.data } : { $: "failed" }, ...CLEAN }));
  useEffect(load, []);
  if (held.$ === "loading") {
    return null;
  }
  if (held.$ === "failed") {
    return <p className="lede">Could not read the server's settings. <button type="button" className="font-semibold text-act-ink underline" onClick={load}>Try again</button></p>;
  }
  const { page } = held;
  const shown = new Set(["lists", ...page.settings.filter((r) => r.web && r.from !== "env").map((r) => r.key)]);
  const keys = page.keys.filter((k) => k.from !== "env");
  return (
    <form autoComplete="off" onSubmit={(ev) => { ev.preventDefault(); soon(); }}>
      {page.error === null ? null : <p className="lede text-bad">{page.error}</p>}
      {page.none === null ? null : <p className="lede text-bad">{page.none}.</p>}
      {GROUPS.map(([title, all]) => (all.some((k) => shown.has(k)) ? (
        <Fragment key={title}>
          <h2 className="label">{title}</h2>
          {all.filter((k) => shown.has(k)).map((k) => (k === "vendors" ? <Vendors key={k} /> : k === "lists" ? <Lists key={k} /> : k === "hidden_models" ? <Hidden key={k} /> : k === "default_model" || k === "summary_model" ? <Picked key={k} at={k} /> : <Plain key={k} at={k} />))}
        </Fragment>
      ) : null))}
      {page.profiles === null ? null : <><h2 className="label">Profiles</h2><Profiles /></>}
      {keys.length === 0 ? null : <><h2 className="label">Keys</h2>{keys.map((k) => <Secret key={k.name} k={k} />)}</>}
      <p className="lede pt-6">Monhive version {page.release}</p>
    </form>
  );
}
