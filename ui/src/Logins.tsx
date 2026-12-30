import { CaretRightIcon, DesktopIcon, DeviceMobileIcon, DeviceTabletIcon, PlusIcon, QuestionIcon, TerminalWindowIcon } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import { clock, short_day_said } from "../../lib/time.ts";
import type { ListedLogin } from "../../protocol/app.ts";
import { api } from "./api.ts";
import { Ask } from "./Ask.tsx";
import { Dots } from "./Dots.tsx";
import { Group, Row } from "./Form.tsx";
import { Button, buttonVariants, Dialog, DialogContent, DialogHeader, DialogTitle, FieldDescription, Input, Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "./kit/kit.ts";
import { note, useMonland } from "./monland.ts";

const FAILED = "Could not read them. Trying again…";
const OLD = "This browser signed in too long ago to see them. Sign out here and sign in again.";

function icon({ kind, what }: ListedLogin): ReactNode {
  return kind === "computer" ? <TerminalWindowIcon /> : kind === "unknown" ? <QuestionIcon /> : / on iPad$/.test(what) ? <DeviceTabletIcon /> : / on (iPhone|Android)$/.test(what) ? <DeviceMobileIcon /> : <DesktopIcon />;
}

function used(l: ListedLogin): string {
  return l.open ? (l.kind === "computer" ? "on now" : "open now") : l.used === 0 ? (l.let_in_by === "" ? "last use not known" : "not used yet") : "last used " + short_day_said(l.used);
}

function Login({ l, open }: { l: ListedLogin; open: () => void }): ReactNode {
  return (
    <Item size="xs" className="flex-nowrap px-0 text-start" render={<button type="button" onClick={open} />}>
      <ItemMedia variant="icon" className="text-dim [&_svg]:size-6!">{icon(l)}</ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="line-clamp-none text-base wrap-anywhere">{l.name || l.what}</ItemTitle>
        <ItemDescription className="line-clamp-none"><Dots parts={[l.name === "" ? null : l.what, l.kind === "computer" ? "your mons work on it" : null, l.mine ? "this one" : used(l)]} /></ItemDescription>
      </ItemContent>
      <ItemActions><CaretRightIcon className="size-4 text-dim" /></ItemActions>
    </Item>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }): ReactNode {
  return <div><dt className="text-sm text-muted-foreground">{name}</dt><dd className="wrap-anywhere">{children}</dd></div>;
}

function moment(at: number): string {
  return short_day_said(at) + ", " + clock(at, at);
}

function Opened({ l, out, done }: { l: ListedLogin; out: () => void; done: (now: ListedLogin | null) => void }): ReactNode {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [name, setName] = useState(l.name);
  const [busy, setBusy] = useState(false);
  const act = async (verb: string, body: object, said: string, now: ListedLogin | null) => {
    setBusy(true);
    const got = await post("/api/logins/" + l.id + verb, body);
    setBusy(false);
    note(got.error === undefined ? said : text_of(got.error));
    if (got.ok === true || got.status === 404) {
      done(got.ok === true ? now : null);
    }
  };
  return (
    <DialogContent ref={box} initialFocus={box} className="max-h-[calc(100dvh-3rem)] overflow-y-auto">
      <DialogHeader><DialogTitle className="pe-8 wrap-anywhere">{l.name || l.what}</DialogTitle></DialogHeader>
      <form className="contents" onSubmit={(ev) => { ev.preventDefault(); void act("", { name }, "Saved.", { ...l, name: name.trim() }); }}>
        <Row name="Name" control={id}><Input id={id} className="h-11" maxLength={40} placeholder={l.what} value={name} onChange={(ev) => setName(ev.target.value)} /></Row>
        <dl className="grid gap-3">
          <Fact name="What it is">{l.kind === "computer" ? l.what + ", a computer your mons work on" : l.what}</Fact>
          <Fact name="Signed in">{[l.at === 0 ? "" : moment(l.at), l.let_in_by === "" ? "" : "let in by " + l.let_in_by].filter((x) => x !== "").join(", ") || "Not known"}</Fact>
          <Fact name="Last used">{(l.open || l.mine ? "Now" : l.used === 0 ? (l.let_in_by === "" ? "Not known" : "Not yet") : moment(l.used)) + (l.address === null ? "" : ", at " + l.address.replace(/^https:\/\//, ""))}</Fact>
        </dl>
        <div className="flex justify-between gap-2">
          <Button variant="destructive" size="lg" className="h-11" disabled={busy} onClick={() => (l.mine ? out() : void act("/revoke", {}, (l.name || l.what) + " is signed out.", null))}>Sign it out</Button>
          <Button type="submit" size="lg" className="h-11" disabled={busy}>Save</Button>
        </div>
      </form>
    </DialogContent>
  );
}

export function Logins({ out }: { out: () => void }): ReactNode {
  const [rows, setRows] = useState<ListedLogin[] | null>(null);
  // why the last read of them failed
  const [why, setWhy] = useState("");
  // n: each opening is a dialog of its own
  const [opened, setOpened] = useState<{ l: ListedLogin; n: number; on: boolean } | null>(null);
  const load = () => void api("/api/logins").then((got) => {
    setWhy(got.ok ? "" : got.status === 403 ? OLD : FAILED);
    got.ok && setRows(got.data);
  });
  // a note may say that one more is signed in, and one may have come while the server was away
  const [banner, offline] = [useMonland((s) => s.banner), useMonland((s) => s.offline)];
  useEffect(load, [banner, offline]);
  useEffect(() => {
    const again = why === FAILED ? setInterval(load, 2000) : undefined;
    return () => clearInterval(again);
  }, [why]);
  const others = rows?.filter((l) => l.kind !== "computer" && !l.mine) ?? [];
  const [one, more] = others.every((l) => l.kind === "browser") ? ["browser", "browsers"] : ["other", "others"];
  const out_others = async () => {
    const got = await post("/api/logins/revoke-others", {});
    note(got.error === undefined ? "All others are signed out." : text_of(got.error));
    got.error === undefined && setRows((had) => had?.filter((l) => l.kind === "computer" || l.mine) ?? null);
    load();
  };
  const close = (n: number) => setOpened((now) => (now?.n === n ? { ...now, on: false } : now));
  const changed = (id: string, now: ListedLogin | null) => {
    setRows((had) => had?.flatMap((l) => (l.id !== id ? [l] : now === null ? [] : [now])) ?? null);
    load();
  };
  return (
    <Group title="Phones and computers" about="All that is signed in to this Monland.">
      {rows === null ? (why === "" ? null : <FieldDescription>{why}</FieldDescription>) : (
        <div className="grid gap-1">
          {[...rows.filter((l) => l.mine), ...rows.filter((l) => !l.mine)].map((l) => <Login key={l.id} l={l} open={() => setOpened((was) => ({ l, n: (was?.n ?? 0) + 1, on: true }))} />)}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <a href="/auth" className={cn(buttonVariants({ size: "lg" }), "h-11")}><PlusIcon weight="bold" />Add a device</a>
        {others.length === 0 ? null : (
          <Ask title="Sign out all others?" about={others.length + " " + (others.length === 1 ? one : more) + " will have to be let in again. Computers your mons work on stay."} verb="Sign out" yes={() => void out_others()}>
            <Button variant="secondary" size="lg" className="h-11">Sign out all others</Button>
          </Ask>
        )}
      </div>
      {opened === null ? null : <Dialog open={opened.on} onOpenChange={(on) => on || close(opened.n)}><Opened key={opened.n} l={opened.l} out={out} done={(now) => { close(opened.n); changed(opened.l.id, now); }} /></Dialog>}
    </Group>
  );
}
