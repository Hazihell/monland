import { KeyIcon } from "@phosphor-icons/react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { text_of } from "../../lib/json.ts";
import type { ListedToken } from "../../protocol/app.ts";
import { post } from "../../lib/post.ts";
import { day_said } from "../../lib/time.ts";
import { api } from "./api.ts";
import { Ask } from "./Ask.tsx";
import { Group, Row, told } from "./Form.tsx";
import { Button, Input, Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle, NativeSelect, NativeSelectOption, Textarea } from "./kit/kit.ts";
import { note, useMonland } from "./monland.ts";
import { Dots } from "./Dots.tsx";

function Token({ t, load }: { t: ListedToken; load: () => void }): ReactNode {
  const revoke = async () => {
    const out = await post("/api/tokens/" + t.id + "/revoke", {});
    note(out.error === undefined ? t.name + " is revoked." : text_of(out.error));
    load();
  };
  return (
    <Item size="xs" className="flex-nowrap px-0">
      <ItemMedia variant="icon"><KeyIcon className="size-5 text-dim" /></ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="line-clamp-none wrap-anywhere">{t.name}</ItemTitle>
        <ItemDescription className="line-clamp-none"><Dots parts={["as " + t.mon_name, "made " + day_said(t.made), t.used === 0 ? "never used" : "last used " + day_said(t.used)]} /></ItemDescription>
      </ItemContent>
      <ItemActions>
        <Ask title={"Revoke " + t.name + "?"} about="A script that signs in with it stops working." verb="Revoke" yes={() => void revoke()}><Button variant="secondary" size="sm">Revoke</Button></Ask>
      </ItemActions>
    </Item>
  );
}

// the tokens scripts sign in with, each acting as one mon: listed, made
// (shown once, to copy) and revoked
export function Tokens(): ReactNode {
  const team = useMonland((s) => s.team);
  const mons = team.filter((m) => m.archived === 0);
  const [rows, setRows] = useState<ListedToken[] | null>(null);
  const [mon, setMon] = useState("");
  const [name, setName] = useState("");
  const id = useId();
  const [made, setMade] = useState<{ name: string; secret: string } | null>(null);
  const load = () => void api("/api/tokens").then((got) => setRows(got.ok ? got.data : null));
  useEffect(load, []);
  const make = async () => {
    const out = await post("/api/tokens", { mon: mon || mons[0]?.id || "", name });
    if (out.error !== undefined) {
      note(text_of(out.error));
      return;
    }
    setMade({ name: text_of(out.name), secret: text_of(out.secret) });
    setName("");
    load();
  };
  const copy = (secret: string) => void navigator.clipboard.writeText(secret).then(() => note("Copied."), () => note("Could not copy: select it and copy it."));
  if (rows === null) {
    return null;
  }
  return (
    <Group title="Scripts" about={<>A token lets a script act as one mon: message it, notify you, start its submons and call what addons have for scripts, such as reading a page with the browser's sign-ins, with <code>monland message</code>, <code>monland notify</code>, <code>monland submon</code> and <code>monland addon</code>, signed in as <code>MONLAND_TOKEN</code>. A mon's run timers get tokens of their own.</>}>
      {rows.length === 0 ? null : <div>{rows.map((t) => <Token key={t.id} t={t} load={load} />)}</div>}
      {made === null ? null : (
        <Row name={made.name} control={id} about="Copy it now: it isn't shown again.">
          <Textarea {...told(id)} className="min-h-0 font-mono text-sm break-all" rows={1} readOnly value={made.secret} aria-label="The new token" onFocus={(ev) => ev.target.select()} />
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => copy(made.secret)}>Copy</Button>
            <Button variant="secondary" size="sm" onClick={() => setMade(null)}>Done</Button>
          </div>
        </Row>
      )}
      <form onSubmit={(ev) => { ev.preventDefault(); void make(); }}>
        <Row name="New token" about="The mon it acts as, and a name for what uses it.">
          <NativeSelect className="w-full" aria-label="Its mon" value={mon || mons[0]?.id || ""} onChange={(ev) => setMon(ev.target.value)}>
            {mons.map((m) => <NativeSelectOption key={m.id} value={m.id}>{m.name}</NativeSelectOption>)}
          </NativeSelect>
          <Input aria-label="Its name" placeholder="Name, such as backup-check" maxLength={40} value={name} onChange={(ev) => setName(ev.target.value)} />
          <div><Button type="submit" variant="secondary" size="sm" disabled={mons.length === 0}>Make a token</Button></div>
        </Row>
      </form>
    </Group>
  );
}
