import { CaretDownIcon, CaretRightIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import { day_said } from "../../lib/time.ts";
import type { Allow, AddonRow, Place, SettingShown, Value } from "../../protocol/addon.ts";
import { api } from "./api.ts";
import { Ask } from "./Ask.tsx";
import { Group, OnOff, Row } from "./Form.tsx";
import {
  Alert, AlertDescription, AlertTitle, Badge, Button, buttonVariants, Collapsible, CollapsibleContent, CollapsibleTrigger, FieldError, FieldGroup, FieldTitle, Input, Item, ItemActions, ItemContent, ItemDescription, ItemTitle, Spinner,
} from "./kit/kit.ts";
import { holds, note } from "./monland.ts";
import { draft_of, value_of, ValueField, type Draft } from "./ValueField.tsx";

const EVERY = 2000;

const ASKS: Record<NonNullable<AddonRow["tools"][number]["asks"]>, string> = { password: "Asks before a password", money: "Asks before spending", send: "Asks before sending" };

const PLACES: Record<Place, string> = { menu: "A row in each mon's menu", page: "A page", head: "That page's head", lead: "What stays over that page", foot: "What stays under that page", beside: "The list beside that page", panel: "A place beside the chat", submon: "A place on a submon's page", card: "A card for a link to its page", settings: "A settings screen", "settings-head": "That screen's head", "settings-foot": "What stays under that screen" };

const HOLDS: Record<Allow["for"], string> = { password: "Use a password", send: "Send", secret: "Read a saved secret" };

function state(x: AddonRow): { text: string; bad: boolean } {
  if (!x.on) {
    return { text: "Off", bad: false };
  }
  if (x.dev !== null && x.dev.failed !== null) {
    return { text: "What is saved in its folder now doesn't run." + (x.broken === null ? " The version before it still does." : ""), bad: true };
  }
  if (x.broken !== null) {
    return { text: "Can't be used: " + x.broken.replace(/\.$/, "") + ".", bad: true };
  }
  if (x.process?.state === "down") {
    return { text: "Down: it " + x.process.why.replace(/\.$/, "") + ". Monland keeps trying to start it.", bad: true };
  }
  if (x.app !== null && x.app.failed !== null) {
    return { text: "On, but its part of the app can't be shown.", bad: true };
  }
  if (x.process?.state === "up") {
    return { text: x.process.notice === null ? "Running" : "Running. " + x.process.notice, bad: false };
  }
  return { text: x.process === null ? "On" : "Starting…", bad: false };
}

function Setting({ s, save }: { s: SettingShown; save: (key: string, value: Value) => Promise<string> }): ReactNode {
  const { field } = s;
  const kept = "value" in s ? draft_of(field, s.value) : "";
  const [typed, setTyped] = useState<Draft | null>(null);
  const [why, setWhy] = useState("");
  const send = async (draft: Draft) => {
    const no = draft === kept ? "" : await save(field.key, value_of(field, draft));
    setWhy(no);
    if (no === "") {
      setTyped((now) => (now === draft ? null : now));
    }
  };
  const at_once = field.$ === "toggle" || field.$ === "choice";
  const set = "set" in s && s.set;
  return (
    <ValueField
      field={field}
      draft={typed ?? kept}
      note={field.$ === "secret" ? (set ? "Set. Type a new one to replace it" : "Not set") : undefined}
      end={set ? <Button variant="secondary" size="sm" aria-label={"Remove " + field.label} onClick={() => void save(field.key, null).then(setWhy)}>Remove</Button> : null}
      why={why === "" ? undefined : why}
      set={(draft) => {
        setTyped(draft);
        at_once && void send(draft);
      }}
      left={() => typed !== null && void send(typed)}
    />
  );
}

function Tools({ x }: { x: AddonRow }): ReactNode {
  return (
    <div>
      <FieldTitle>Its tools</FieldTitle>
      <ul>
        {x.tools.map((t) => (
          <Item key={t.name} size="xs" className="px-0" render={<li />}>
            <ItemContent className="min-w-0">
              <ItemTitle className="line-clamp-none flex flex-wrap gap-2 font-mono text-sm wrap-anywhere">{t.name}{t.asks === undefined ? null : <Badge variant="secondary" className="font-sans">{ASKS[t.asks]}</Badge>}</ItemTitle>
              <ItemDescription className="wrap-anywhere">{t.info}</ItemDescription>
            </ItemContent>
          </Item>
        ))}
      </ul>
    </div>
  );
}

function InApp({ app }: { app: NonNullable<AddonRow["app"]> }): ReactNode {
  return (
    <div className="grid gap-1 text-sm wrap-anywhere text-muted-foreground">
      <FieldTitle className="text-foreground">In this app</FieldTitle>
      <p>{app.places.map((place) => PLACES[place]).join(", ").replaceAll(", A", ", a").replaceAll(", T", ", t").replace(/, ([^,]*)$/, " and $1")}. {app.address === null ? "" : "Its page is at /m/<mon>/" + app.address + ". "}Its code runs in the app's page, where it can do what you can.</p>
      {app.calls.length === 0 ? null : <p>It asks its own program for:</p>}
      <ul className="list-disc ps-5">{app.calls.map((c) => <li key={c.name}><code>{c.name}</code>: {c.info}</li>)}</ul>
      {app.failed === null ? null : <p className="whitespace-pre-wrap text-destructive">It isn't shown now: {app.failed}</p>}
    </div>
  );
}

function Saved({ x, forget }: { x: AddonRow; forget: (name: string) => void }): ReactNode {
  return (
    <div>
      <FieldTitle>Saved secrets</FieldTitle>
      <ul>
        {x.saved.map((name) => (
          <Item key={name} size="xs" className="flex-nowrap px-0" render={<li />}>
            <ItemContent className="min-w-0"><ItemTitle className="line-clamp-none wrap-anywhere">{name}</ItemTitle></ItemContent>
            <ItemActions>
              <Ask title={"Remove " + name + "?"} about={"What " + x.name + " saved under this name is deleted, and can't be brought back."} verb="Remove" yes={() => forget(name)}>
                <Button variant="secondary" size="sm" aria-label={"Remove " + name}>Remove</Button>
              </Ask>
            </ItemActions>
          </Item>
        ))}
      </ul>
    </div>
  );
}

function Allowed({ x, revoke }: { x: AddonRow; revoke: (a: Allow) => void }): ReactNode {
  return (
    <div>
      <FieldTitle>Always allowed, for all your mons</FieldTitle>
      <ul>
        {x.allows.map((a) => (
          <Item key={a.for + " " + a.scope} size="xs" className="flex-nowrap px-0" render={<li />}>
            <ItemContent className="min-w-0">
              <ItemTitle className="line-clamp-none wrap-anywhere">{HOLDS[a.for]}: {a.scope}</ItemTitle>
              <ItemDescription>since {day_said(a.at)}</ItemDescription>
            </ItemContent>
            <ItemActions><Button variant="secondary" size="sm" aria-label={"Revoke " + a.scope} onClick={() => revoke(a)}>Revoke</Button></ItemActions>
          </Item>
        ))}
      </ul>
    </div>
  );
}

export function Addon({ x, load, open = false }: { x: AddonRow; load: () => Promise<void>; open?: boolean }): ReactNode {
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const now = state(x);
  const at = "/api/addons/" + x.id;
  const send = async (to: string, body: object): Promise<string> => {
    const hold = "addon " + x.id;
    holds(hold, true);
    const out = await post(to, body);
    await load();
    holds(hold, false);
    return out.error === undefined ? "" : text_of(out.error);
  };
  const change = async (what: "update" | "on" | "off" | "remove", said?: string) => {
    setBusy(true);
    const no = await send(at, { do: what });
    setBusy(false);
    setWhy(no);
    if (no === "" && said !== undefined) {
      note(said);
    }
  };
  return (
    <Collapsible defaultOpen={open}>
      <CollapsibleTrigger className="group flex min-h-13 w-full items-center justify-between gap-4 py-1.5 text-left">
        <span className="min-w-0">
          <span className="wrap-anywhere">{x.name}</span>
          <span className={cn("block text-sm wrap-anywhere", now.bad ? "text-destructive" : "text-muted-foreground")}>{now.text}</span>
        </span>
        <CaretDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <FieldGroup className="gap-6 pt-2 pb-5 wrap-anywhere">
          <div className="grid gap-1 text-sm wrap-anywhere text-muted-foreground">
            {x.about === "" ? null : <p className="text-foreground">{x.about}</p>}
            {x.dev !== null ? <p>Being worked on: it runs the files in <code>{x.dev.from}</code> as they are saved. Update puts {x.shipped ? "back the one that comes with Monland" : "its newest commit in their place"}.</p> : x.shipped ? <p>Comes with Monland, which updates it.</p> : <p>From <code>{x.url}</code>, at <code>{x.commit.slice(0, 12)}</code></p>}
          </div>
          <OnOff name="On" about="Off, it stops and its tools go. What it keeps stays, unless it says otherwise above." on={x.on} disabled={busy} turn={(on) => void change(on ? "on" : "off")} />
          {x.settings.map((s) => <Setting key={s.field.key} s={s} save={(key, value) => send(at + "/settings", { set: { [key]: value } })} />)}
          {x.on && x.app?.places.includes("settings") === true ? <div><Link to={"/settings/addon/" + x.id} className={buttonVariants({ variant: "secondary", size: "sm" })}>Open its settings<CaretRightIcon /></Link></div> : null}
          {x.app === null ? null : <InApp app={x.app} />}
          {x.replaces.length === 0 ? null : <p className="text-sm text-muted-foreground">Your submons use it in place of tools of their own: {x.replaces.join(", ")}.</p>}
          {x.tools.length === 0 ? null : <Tools x={x} />}
          {x.saved.length === 0 ? null : <Saved x={x} forget={(name) => void send(at + "/forget", { name }).then(setWhy)} />}
          {x.allows.length === 0 ? null : <Allowed x={x} revoke={(a) => void send(at + "/revoke", { for: a.for, scope: a.scope }).then(setWhy)} />}
          {why === "" ? null : <FieldError className="wrap-anywhere">{why}</FieldError>}
          <div className="flex flex-wrap items-center gap-2">
            {x.shipped && x.dev === null ? null : <Button variant="secondary" size="sm" disabled={busy} onClick={() => void change("update", x.name + " is updated.")}>Update</Button>}
            <Ask title={x.shipped ? "Delete all " + x.name + " keeps?" : "Remove " + x.name + "?"} about={"Its settings, its saved secrets and all the data it keeps are deleted, and can't be brought back. " + (x.shipped ? "It is off then." : "To keep them, turn it off instead.")} verb={x.shipped ? "Delete" : "Remove"} yes={() => void change("remove", x.name + (x.shipped ? " is off, and all it kept is deleted." : " is removed."))}>
              <Button variant="destructive" size="sm" disabled={busy}>{x.shipped ? "Delete its data" : "Remove"}</Button>
            </Ask>
            {busy ? <Spinner className="text-muted-foreground" /> : null}
          </div>
        </FieldGroup>
      </CollapsibleContent>
    </Collapsible>
  );
}

function Install({ load }: { load: () => Promise<void> }): ReactNode {
  const [url, setUrl] = useState("");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const ask = useRef<HTMLButtonElement>(null);
  const from = url.trim();
  const install = async () => {
    setBusy(true);
    holds("install", true);
    const out = await post("/api/addons", { url: from });
    await load();
    holds("install", false);
    setBusy(false);
    setWhy(out.error === undefined ? "" : text_of(out.error));
    if (out.error === undefined) {
      setUrl("");
      note(text_of(out.name) + " is installed.");
    }
  };
  return (
    <form onSubmit={(ev) => { ev.preventDefault(); ask.current?.click(); }}>
      <Row name="Install one" about="From a git repo's address, or its full path on the server's computer." why={why === "" ? undefined : why}>
        <Input aria-label="The repo's address" placeholder="https://github.com/…" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} value={url} disabled={busy} onChange={(ev) => setUrl(ev.target.value)} />
        <div>
          <Ask
            title="Install this addon?"
            about={"Its code comes from " + from + ". It runs on the server's computer with your access: it can read and change your files, use what you are signed in to there, and reach the network. A part of it may run in this app too, where it can do what you can. Install it only if you trust who wrote it."}
            verb="Install"
            bad={false}
            yes={() => void install()}
          >
            <Button ref={ask} variant="secondary" size="sm" disabled={busy || from === ""}>{busy ? "Installing…" : "Install"}</Button>
          </Ask>
        </div>
      </Row>
    </form>
  );
}

function Locked({ stuck, load }: { stuck: AddonRow[]; load: () => Promise<void> }): ReactNode {
  const reset = async () => {
    const out = await post("/api/vault", { do: "reset" });
    note(out.error === undefined ? "The vault is reset. Set your addons' secrets again." : text_of(out.error));
    await load();
  };
  return (
    <Alert variant="destructive">
      <AlertTitle>{stuck.map((x) => x.name).join(", ")} can't read {stuck.length === 1 ? "its" : "their"} saved secrets</AlertTitle>
      <AlertDescription className="grid gap-3 wrap-anywhere">
        <p>It says: {stuck[0].locked}. If the key can't be brought back, reset the vault to go on without them.</p>
        <Ask title="Reset the vault?" about="Every secret your addons keep is lost, in all of them: the secrets in their settings, and the passwords and sign-ins they saved. Their other settings and data stay." verb="Reset" yes={() => void reset()}>
          <Button variant="destructive" size="sm" className="justify-self-start">Reset the vault</Button>
        </Ask>
      </AlertDescription>
    </Alert>
  );
}

export function Addons(): ReactNode {
  const [rows, setRows] = useState<AddonRow[] | null | undefined>(undefined);
  const load = useCallback(() => api("/api/addons").then((got) => setRows((was) => (got.ok ? got.data.addons : was ?? null))), []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), EVERY);
    return () => clearInterval(timer);
  }, [load]);
  if (rows === undefined) {
    return null;
  }
  const stuck = (rows ?? []).filter((x) => x.locked !== null);
  return (
    <Group title="Addons" about="Programs that add tools for your mons, cards in the chat, places in this app and work in the background.">
      {rows === null ? <FieldError>Could not read them. Trying again…</FieldError> : null}
      {stuck.length === 0 ? null : <Locked stuck={stuck} load={load} />}
      {rows === null || rows.length === 0 ? null : <div>{rows.map((x) => <Addon key={x.id} x={x} load={load} />)}</div>}
      <Install load={load} />
    </Group>
  );
}
