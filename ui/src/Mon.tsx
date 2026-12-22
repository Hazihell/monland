import { ShuffleIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { err_why } from "../../lib/err.ts";
import { get, text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import { OVERVIEW_LINES, OVERVIEW_LINES_MOST, type MonRow, type MonSettings, type MonsPage as All } from "../../protocol/app.ts";
import { api } from "./api.ts";
import { Avatar, Face, look_of, look_text } from "./Avatar.tsx";
import { Back } from "./Back.tsx";
import { Confirm, Group, GROUPS, OnOff, Row } from "./Form.tsx";
import { Alert, AlertDescription, Button, buttonVariants, Empty, EmptyDescription, FieldDescription, Input, Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle, NativeSelect, NativeSelectOption, Textarea } from "./kit/kit.ts";
import { act, holds, note, show, useMonhive } from "./monhive.ts";
import { Versions } from "./Versions.tsx";

const Importer = lazy(() => import("./Importer.tsx"));

type Form = Pick<MonSettings, "name" | "about" | "picture" | "prompt" | "overview" | "manage" | "account"> & { overview_lines: string };

const NAME = 24;
const ABOUT = 120;

async function mons_read(): Promise<All | null> {
  const got = await api("/api/mons");
  return got.ok ? got.data : null;
}

// what Overview adds to each request: about 400 B a line
function overview_cost(lines: number, mons: number): string {
  if (mons === 0) {
    return "Adds nothing now: there are no other mons.";
  }
  const kb = (lines * mons * 400) / 1000;
  const size = kb < 10 ? String(Math.round(kb * 10) / 10) : String(Math.round(kb));
  return "Adds about " + size + " KB to every request (" + lines + (lines === 1 ? " line" : " lines") + " × " + mons + (mons === 1 ? " mon" : " mons") + ").";
}

const UNREACHED = "Can't reach Monhive.";

// a picture cropped square to 256 px, into the media store of a mon
async function picture_up(file: File, mon: string): Promise<string> {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(256, side);
  canvas.getContext("2d")?.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
  const got = await api("/api/media", { query: { name: "picture.png", mon }, init: { method: "POST", body: blob } });
  if (!got.ok) {
    throw new Error(got.error ?? (got.status === null ? UNREACHED : "HTTP " + got.status));
  }
  return got.data.url;
}

// the MCP servers of the devices, each on or off for every mon; the client
// holds the mon while its settings are open, to know which are on
function McpSwitches({ mon }: { mon: string }): ReactNode {
  const held = useMonhive((s) => s.mon === mon && s.loaded);
  const servers = useMonhive((s) => s.mcp);
  useEffect(() => {
    show(mon, false);
    return () => show(null);
  }, [mon]);
  if (!held) {
    return null;
  }
  return (
    <Group title="MCP servers">
      {servers.length === 0
        ? <FieldDescription>None set up. Add them as <code>mcp</code> in a device's own config.json: they run on that device.</FieldDescription>
        : servers.map((p) => <OnOff key={p.name} name={p.name} on={p.on} turn={() => act({ $: "McpSwitch", name: p.name })} />)}
    </Group>
  );
}

// a's settings, saved as they change, or a new mon's, made with Create
function Fields({ a, all }: { a: MonSettings | null; all: All }): ReactNode {
  const navigate = useNavigate();
  const here = useMonhive((s) => s.mon);
  const others = useMonhive((s) => s.team.filter((m) => m.archived === 0 && m.id !== a?.id).length);
  const [seed] = useState(() => String(Math.random()));
  const [first] = useState<Form>(() => ({
    name    : a?.name ?? "",
    about   : a?.about ?? "",
    picture : a?.picture ?? look_text(look_of("", seed)),
    prompt  : a?.prompt ?? "",
    overview: a?.overview ?? false,
    manage  : a?.manage ?? false,
    account : a?.account ?? all.accounts[0] ?? "",
    overview_lines: String(a?.overview_lines ?? OVERVIEW_LINES),
  }));
  const [form, setForm] = useState(first);
  // what the server has, as far as this page knows: an edit sends only what
  // differs, so it keeps what a mon changed meanwhile
  const kept = useRef(first);
  // the prompt follows the name until it is written by hand
  const [template, setTemplate] = useState(a?.own === true ? null : all.template);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(0);
  const [importing, setImporting] = useState(false);
  const [asking, setAsking] = useState(false);
  const id = useId();
  const saves = useRef(Promise.resolve());
  const file = useRef<HTMLInputElement>(null);
  const accounts = all.accounts.includes(form.account) || form.account === "" ? all.accounts : [...all.accounts, form.account];
  // its settings changed elsewhere (by the mon itself, or another page): read
  // again, each field not being edited here taken as the server has it now
  const edited = useMonhive((s) => s.team.find((m) => m.id === a?.id)?.edited ?? 0);
  const seen = useRef(edited);
  useEffect(() => {
    if (a === null || edited === seen.current) {
      return;
    }
    seen.current = edited;
    const typed = form.prompt !== kept.current.prompt;
    void mons_read().then((got) => {
      const now = got?.mons.find((x) => x.id === a.id);
      if (got === null || now === undefined) {
        return;
      }
      const was = kept.current;
      const fresh: Form = { name: now.name, about: now.about, picture: now.picture, prompt: now.prompt, overview: now.overview, manage: now.manage, account: now.account, overview_lines: String(now.overview_lines) };
      kept.current = fresh;
      setForm((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === was[k as keyof Form] ? fresh[k as keyof Form] : v])) as Form);
      if (fresh.prompt !== was.prompt) {
        setSaved((n) => n + 1);
        if (!typed) {
          setTemplate(now.own ? null : got.template);
        }
      }
    });
  }, [a, edited, form.prompt]);

  const send = (next: Form) => {
    holds("mon", true);
    const last = saves.current.then(async () => {
      // a prompt that follows the name is the server's to follow
      const changed = a === null ? { ...next, ...(accounts.length < 2 ? { account: undefined } : {}) } : Object.fromEntries(Object.entries(next).filter(([k, v]) => kept.current[k as keyof Form] !== v && !(k === "prompt" && template !== null)));
      if (Object.keys(changed).length === 0) {
        return;
      }
      const out = await post("/api/mons" + (a === null ? "" : "/" + a.id), changed);
      setWhy(out.error === undefined ? "" : text_of(out.error));
      if (out.error !== undefined) {
        return;
      }
      kept.current = { ...kept.current, ...changed };
      if ("prompt" in changed) {
        setSaved((n) => n + 1);
      }
      if (a === null) {
        void navigate({ to: "/m/$mon", params: { mon: text_of(get(out.mon, "id")) } });
      }
    }).finally(() => holds("mon", saves.current !== last));
    saves.current = last;
    return last;
  };
  // typed fields save when left, switches and picks at once
  const set = (to: Partial<Form>, now = false) => {
    const next = { ...form, ...to };
    if (to.name !== undefined && template !== null) {
      next.prompt = to.name.trim() === "" ? "" : template.replaceAll("{Name}", to.name.trim());
    }
    setForm(next);
    if (now && a !== null) {
      void send(next);
    }
  };
  const left = () => {
    if (a !== null) {
      void send(form);
    }
  };
  const upload = (got: File | undefined) => {
    if (got === undefined) {
      return;
    }
    setBusy(true);
    picture_up(got, a?.id ?? here).then((url) => set({ picture: url }, true), (err: unknown) => setWhy("Could not upload it: " + err_why(err))).finally(() => setBusy(false));
  };
  const archive = () => {
    if (a !== null) {
      void post("/api/mons/" + a.id + "/archive", {}).then((out) => (out.error === undefined ? void navigate({ to: "/", replace: true }) : note(text_of(out.error))));
    }
  };

  return (
    <section className="page">
      <header className="head">
        {a === null ? <Back to="/" label="Back to your mons" /> : <Back to={"/m/" + a.id} label="Back to the chat" />}
        <h1>{a === null ? "New mon" : form.name}</h1>
      </header>
      <div className="scroll">
        <form className={GROUPS} autoComplete="off" onSubmit={(ev) => { ev.preventDefault(); void send(form); }}>
          <div className="grid place-items-center gap-4 pt-4 pb-2">
            <Face picture={form.picture} id={a?.id ?? seed} size={132} lit />
            <div className="flex flex-wrap justify-center gap-2">
              {a === null
                ? <Button variant="secondary" size="sm" onClick={() => set({ picture: look_text(look_of("", String(Math.random()))) })}><ShuffleIcon weight="bold" />Another look</Button>
                : <Link to="/m/$mon/look" params={{ mon: a.id }} className={buttonVariants({ variant: "secondary", size: "sm" })}><Avatar look={look_of(form.picture, a.id)} size={22} />Draw its look</Link>}
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => file.current?.click()}><UploadSimpleIcon weight="bold" />{busy ? "Uploading…" : "Upload a picture"}</Button>
              <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(ev) => { upload(ev.target.files?.[0]); ev.target.value = ""; }} />
            </div>
          </div>
          <Group>
            <Row name="Name" label={id + "name"}>
              <Input id={id + "name"} maxLength={NAME} spellCheck={false} value={form.name} onChange={(ev) => set({ name: ev.target.value })} onBlur={left} />
            </Row>
            <Row name="About" about="For the team list and the other mons." label={id + "about"}>
              <Input id={id + "about"} maxLength={ABOUT} value={form.about} onChange={(ev) => set({ about: ev.target.value })} onBlur={left} />
            </Row>
            <Row name="System prompt" about="Who it is and what it does." label={id + "prompt"}>
              <Textarea id={id + "prompt"} className="max-h-[50dvh] min-h-36" value={form.prompt} placeholder={template?.replace(/\{Name\}\.?/g, "…")} onChange={(ev) => { setTemplate(null); set({ prompt: ev.target.value }); }} onBlur={left} />
            </Row>
            {accounts.length < 2 ? null : (
              <Row name="Claude account" about="The Claude sign-in it, its submons and its memory's summaries use, with that account's usage limits and connectors." label={id + "account"}>
                <NativeSelect id={id + "account"} className="w-full" value={form.account} onChange={(ev) => set({ account: ev.target.value }, true)}>
                  {accounts.map((c) => <NativeSelectOption key={c} value={c}>{c}{all.accounts.includes(c) ? "" : " (signed out)"}</NativeSelectOption>)}
                </NativeSelect>
              </Row>
            )}
            <OnOff name="Manage mons" about="It may create, edit, archive and restore mons, when you ask it to. None is deleted." on={form.manage} turn={(on) => set({ manage: on }, true)} />
            <OnOff name="Overview" about="Each turn, the newest lines of every other mon's memory, to zoom into." on={form.overview} turn={(on) => set({ overview: on }, true)} />
            {form.overview ? (
              <Row name="Lines per mon" about={Number.isInteger(Number(form.overview_lines)) && Number(form.overview_lines) >= 1 ? overview_cost(Number(form.overview_lines), others) : undefined} label={id + "lines"}>
                <Input id={id + "lines"} className="max-w-26" type="number" inputMode="numeric" min={1} max={OVERVIEW_LINES_MOST} step={1} value={form.overview_lines} onChange={(ev) => set({ overview_lines: ev.target.value })} onBlur={left} />
              </Row>
            ) : null}
          </Group>
          {why === "" ? null : <Alert variant="destructive"><AlertDescription>{why}</AlertDescription></Alert>}
          {a === null ? <Button type="submit" className="justify-self-end">Create</Button> : (
            <>
              <McpSwitches mon={a.id} />
              <Versions mon={a.id} title="Prompt history" saved={saved} reverted={(prompt) => { kept.current = { ...kept.current, prompt }; setTemplate(prompt === all.template.replaceAll("{Name}", form.name.trim()) ? all.template : null); setForm((f) => ({ ...f, prompt })); }} />
              <Group title="Past chats" about="From Claude and ChatGPT, into its memory." action={<Button variant="secondary" size="sm" aria-label="Import history" onClick={() => setImporting(true)}>Import</Button>} />
              <Group title="Archive" about="Settings can restore it." action={<Button variant="destructive" size="sm" aria-label={"Archive " + a.name} onClick={() => setAsking(true)}>Archive</Button>} />
              <Confirm open={asking} shut={() => setAsking(false)} title={"Archive " + a.name + "?"} about="It leaves the team. A running turn and its jobs finish; its timers pause. Settings can restore it." verb="Archive" bad yes={archive} />
            </>
          )}
        </form>
      </div>
      {importing && a !== null ? <Suspense><Importer mon={a.id} shut={() => setImporting(false)} /></Suspense> : null}
    </section>
  );
}

// a new mon (mon null), or a mon's settings
export function MonPage({ mon }: { mon: string | null }): ReactNode {
  const [all, setAll] = useState<All | null | undefined>(undefined);
  useEffect(() => {
    void mons_read().then(setAll);
  }, [mon]);
  const a = mon === null ? null : all?.mons.find((x) => x.id === mon);
  if (all == null || a === undefined) {
    return <section className="page">{all === undefined ? null : <Empty><EmptyDescription>{all === null ? "Could not read the mons. Try again in a moment." : "No such mon."}</EmptyDescription></Empty>}</section>;
  }
  return <Fields key={mon ?? "new"} a={a} all={all} />;
}

function Gone({ m }: { m: MonRow }): ReactNode {
  const [asking, setAsking] = useState(false);
  // its scratch folders on devices not open now, which a delete can't reach
  const [left, setLeft] = useState<string[]>([]);
  const restore = () => void post("/api/mons/" + m.id + "/restore", {}).then((out) => note(out.error === undefined ? m.name + " is back in the team." : text_of(out.error)));
  const ask = async () => {
    const got = await api("/api/mons/:id/left", { id: m.id });
    setLeft(got.ok ? got.data.left : []);
    setAsking(true);
  };
  const drop = () => void api("/api/mons/:id", { id: m.id, init: { method: "DELETE" } }).then((got) => note(got.ok ? m.name + " is deleted." : got.error ?? UNREACHED));
  return (
    <Item size="xs" className="flex-nowrap px-0" render={<li />}>
      <ItemMedia><Face picture={m.picture} id={m.id} size={32} /></ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="wrap-anywhere">{m.name}</ItemTitle>
        <ItemDescription className="wrap-anywhere">{m.about}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button variant="secondary" size="sm" onClick={restore}>Restore</Button>
        <Button variant="destructive" size="sm" onClick={() => void ask()}>Delete</Button>
      </ItemActions>
      <Confirm
        open={asking}
        shut={() => setAsking(false)}
        title={"Delete " + m.name + " for good?"}
        about={"Its memory is deleted and can't be brought back, and so are its scratch folders on the open devices." + (left.length === 0 ? "" : " These scratch folders stay, on devices not open now: " + left.join(", ") + ".")}
        verb="Delete"
        bad
        yes={drop}
      />
    </Item>
  );
}

// the mons archived, each to restore or delete for good
export function Archived(): ReactNode {
  const gone = useMonhive((s) => s.team).filter((m) => m.archived !== 0);
  return gone.length === 0 ? null : <Group title="Archived mons"><ul>{gone.map((m) => <Gone key={m.id} m={m} />)}</ul></Group>;
}
