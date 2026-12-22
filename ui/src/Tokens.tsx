import { KeyIcon } from "@phosphor-icons/react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { text_of } from "../../lib/json.ts";
import type { ListedToken } from "../../protocol/app.ts";
import { post } from "../../lib/post.ts";
import { day_said } from "../../lib/time.ts";
import { api } from "./api.ts";
import { Confirm, Group, Row, told } from "./Form.tsx";
import { Button, Input, Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle, NativeSelect, NativeSelectOption } from "./kit/kit.ts";
import { note, useMonhive } from "./monhive.ts";
import { Dots } from "./Dots.tsx";

function Token({ t, load }: { t: ListedToken; load: () => void }): ReactNode {
  const [asking, setAsking] = useState(false);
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
      <ItemActions><Button variant="secondary" size="sm" onClick={() => setAsking(true)}>Revoke</Button></ItemActions>
      <Confirm open={asking} shut={() => setAsking(false)} title={"Revoke " + t.name + "?"} about="A script that signs in with it stops working." verb="Revoke" bad yes={() => void revoke()} />
    </Item>
  );
}

// the tokens scripts sign in with, each acting as one mon: listed, made
// (shown once, to copy) and revoked
export function Tokens(): ReactNode {
  const team = useMonhive((s) => s.team);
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
    <Group title="Scripts" about={<>A token lets a script act as one mon: message it, notify you and start its submons, with <code>monhive message</code>, <code>monhive notify</code> and <code>monhive submon</code>, signed in as <code>MONHIVE_TOKEN</code>. A mon's run timers get tokens of their own.</>}>
      {rows.length === 0 ? null : <div>{rows.map((t) => <Token key={t.id} t={t} load={load} />)}</div>}
      {made === null ? null : (
        <Row name={made.name} control={id} about="Copy it now: it isn't shown again.">
          <Input {...told(id)} className="font-mono text-sm" readOnly value={made.secret} aria-label="The new token" onFocus={(ev) => ev.target.select()} />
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
