import { Checkbox } from "@base-ui/react/checkbox";
import { cn } from "cn";
import { useId, useState, type ReactNode } from "react";
import { minute } from "./dates.ts";
import { NEW, type Version } from "./format.ts";
import { Icon, ICONS } from "./icons.tsx";
import { Blank, Button, Input, Sheet, SheetTitle, Sure, Textarea, useRoomy } from "./kit.tsx";
import { Needs, Parts } from "./Parts.tsx";
import { PartSheet } from "./PartSheet.tsx";
import { draft_dropped, draft_saved, draft_set, save_of, SETUP, useCall, useDraft, type Drafted, type Listed, type Mon } from "./setup.ts";
import type { Piece } from "./shared.ts";

type Monland = Piece["monland"];

type Whom = "all" | string[];

const LABEL = "pb-1 text-sm font-medium text-muted-foreground";
const BOX = "w-full rounded-xl border-input bg-popover px-3.5 py-2.5";
const ACT = "h-11 min-w-fit flex-1 px-4";
export const HEADING = "pt-6 pb-1 font-heading text-lg/7 font-bold tracking-[-0.015em]";

export function whom_said(mons: Whom, all: Mon[]): string {
  return mons === "all" ? "All mons" : all.filter((m) => mons.includes(m.id)).map((m) => m.name).join(", ") || "No mon";
}

function Choice({ name, on, turn }: { name: string; on: boolean; turn: () => void }): ReactNode {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3">
      <Checkbox.Root checked={on} onCheckedChange={turn} className="touch-target flex size-5 shrink-0 items-center justify-center rounded-md border-2 border-dim outline-none focus-visible:ring-3 focus-visible:ring-ring/30 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground">
        <Checkbox.Indicator className="grid place-content-center text-current"><Icon d={ICONS.CHECK} className="size-3.5" /></Checkbox.Indicator>
      </Checkbox.Root>
      <span className="min-w-0 wrap-anywhere">{name}</span>
    </label>
  );
}

function Mons({ mons, all, set }: { mons: Whom; all: Mon[]; set: (mons: Whom) => void }): ReactNode {
  const [open, setOpen] = useState(false);
  const id = useId();
  const roomy = useRoomy();
  const picked = mons === "all" ? [] : mons;
  const turn = (mon: string) => {
    const now = picked.includes(mon) ? picked.filter((m) => m !== mon) : [...picked, mon];
    set(now.length === 0 ? "all" : now);
  };
  return (
    <div className="pt-3">
      <div id={id} className={LABEL}>Mons</div>
      <button type="button" aria-labelledby={id + " " + id + "said"} className={cn(BOX, "flex min-h-11 items-center gap-2 border text-left outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30")} onClick={() => setOpen(true)}>
        <span id={id + "said"} className="min-w-0 flex-1 wrap-anywhere">{whom_said(mons, all)}</span><Icon d={ICONS.CARET_BOLD} className="size-3.5 text-muted-foreground" />
      </button>
      <Sheet open={open} close={() => setOpen(false)} className="grid-rows-[auto_minmax(0,1fr)_auto]">
        <SheetTitle className={roomy ? "" : "px-4 pt-3"}>For which mons</SheetTitle>
        <div className={cn("min-h-0 overflow-y-auto", !roomy && "px-4 pt-2")}>
          <Choice name="All mons" on={mons === "all"} turn={() => set("all")} />
          {all.filter((m) => !m.archived || picked.includes(m.id)).map((m) => <Choice key={m.id} name={m.name} on={picked.includes(m.id)} turn={() => turn(m.id)} />)}
        </div>
        <div className={roomy ? "flex justify-end" : "p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"}><Button className="h-11 px-5 max-sm:w-full" onClick={() => setOpen(false)}>Done</Button></div>
      </Sheet>
    </div>
  );
}

function OneVersion({ v, all, open, shut, back }: { v: Version; all: Mon[]; open: boolean; shut: () => void; back: () => void }): ReactNode {
  const roomy = useRoomy();
  const { busy } = SETUP.use();
  const { name, use, mons, parts } = v.format;
  return (
    <Sheet open={open} close={shut} className="grid-rows-[minmax(0,1fr)_auto]">
      <div className={cn("min-h-0 overflow-y-auto pb-4", !roomy && "p-4")}>
        <SheetTitle className="font-bold tracking-[-0.015em]">{"Version " + v.n}</SheetTitle>
        <dl className="mt-3 grid gap-3 wrap-anywhere">
          {[["Name", name], ["Used for", use], ["Mons", whom_said(mons, all)]].map(([what, says]) => <div key={what}><dt className="text-sm font-medium text-muted-foreground">{what}</dt><dd>{says}</dd></div>)}
        </dl>
        <h3 className="mt-4 mb-1 font-sans text-sm font-medium text-muted-foreground">Parts</h3>
        <ol>{parts.map((p) => <li key={p.name} className="border-t border-border py-2.5 wrap-anywhere"><span className="block font-semibold">{p.name}</span><span className="block text-sm/5 text-muted-foreground">{p.says}</span><Needs picture={p.picture} /></li>)}</ol>
      </div>
      <div className={cn("grid grid-cols-2 gap-2", !roomy && "p-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]")}><Button variant="outline" className="h-11" onClick={shut}>Close</Button><Button className="h-11" disabled={busy} onClick={back}>Bring it back</Button></div>
    </Sheet>
  );
}

function Before({ monland, id, at, all }: { monland: Monland; id: string; at: Listed; all: Mon[] }): ReactNode {
  const call = useCall(monland);
  const [n, setN] = useState(0);
  const [open, setOpen] = useState(false);
  const chosen = at.past.find((v) => v.n === n);
  const back = async () => {
    const sent = SETUP.now().drafts.get(id);
    const { why } = await call("back", { id, version: n });
    setOpen(false);
    why === undefined && draft_dropped(id, sent);
    monland.note(why ?? "Version " + n + " is back.");
  };
  return at.past.length === 0 ? null : (
    <>
      <h3 className={HEADING}>Versions before</h3>
      {at.past.map((v, k) => (
        <button key={v.n} type="button" className="-mx-3 flex min-h-11 w-[calc(100%+--spacing(6))] items-center gap-3 rounded-2xl border border-transparent px-3 py-2 text-left transition-colors duration-100 outline-none hover:bg-muted focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50" onClick={() => { setN(v.n); setOpen(true); }}>
          <Icon d={ICONS.CLOCK} className="size-5 text-muted-foreground" />
          <span className="min-w-0 flex-1">Version {v.n}<span className="block text-sm text-muted-foreground">Until {minute((at.past[k + 1] ?? at.now).at)}</span></span>
          <Icon d={ICONS.CARET} className="text-muted-foreground" />
        </button>
      )).toReversed()}
      {chosen === undefined ? null : <OneVersion v={chosen} all={all} open={open} shut={() => setOpen(false)} back={() => void back()} />}
    </>
  );
}

const EMPTY: Omit<Drafted, "key"> = { name: "", says: "", picture: false };

export function FormatEdit({ monland, id }: { monland: Monland; id: string }): ReactNode {
  const { at, draft, known } = useDraft(id);
  const { busy } = SETUP.use();
  const [part, setPart] = useState<{ on: Drafted; at: number; no: number }>({ on: { ...EMPTY, key: "" }, at: -1, no: 0 });
  const [open, setOpen] = useState(false);
  const label = useId();
  if (known === null) {
    return null;
  }
  if (at === undefined && id !== NEW) {
    return <Blank>There is no such format here.</Blank>;
  }
  const set = (now: Partial<typeof draft>) => draft_set(id, { ...draft, ...now });
  const show = (on: Drafted, k: number) => {
    setPart({ on, at: k, no: part.no + 1 });
    setOpen(true);
  };
  const keep = (now: Drafted) => {
    set({ parts: part.at < 0 ? [...draft.parts, now] : draft.parts.map((p) => (p.key === now.key ? now : p)) });
    setOpen(false);
  };
  const remove = () => {
    set({ parts: draft.parts.filter((p) => p.key !== part.on.key) });
    setOpen(false);
  };
  return (
    <>
      <div className="pt-3"><label htmlFor={label + "name"} className={cn("block", LABEL)}>Name</label><Input id={label + "name"} className={BOX} maxLength={40} value={draft.name} onChange={(ev) => set({ name: ev.target.value })} /></div>
      <div className="pt-3"><label htmlFor={label + "use"} className={cn("block", LABEL)}>Used for</label><Textarea id={label + "use"} className={cn(BOX, "min-h-17")} maxLength={300} value={draft.use} onChange={(ev) => set({ use: ev.target.value })} /></div>
      <Mons mons={draft.mons} all={known.mons} set={(mons) => set({ mons })} />
      <h3 className={HEADING}>Parts</h3>
      <Parts parts={draft.parts} busy={busy} set={(parts) => set({ parts })} open={(on) => show(on, draft.parts.indexOf(on))} />
      <Button variant="ghost" className="mt-2 h-11 w-full" disabled={busy || draft.parts.length >= 12} onClick={() => show({ ...EMPTY, key: crypto.randomUUID() }, -1)}><Icon d={ICONS.PLUS} />Add a part</Button>
      {part.no === 0 ? null : <PartSheet key={part.no} open={open} part={part.on} taken={draft.parts.filter((p) => p.key !== part.on.key).map((p) => p.name)} keep={keep} remove={part.at < 0 ? undefined : remove} close={() => setOpen(false)} />}
      {at === undefined ? null : <Before monland={monland} id={id} at={at} all={known.mons} />}
    </>
  );
}

export function FormatFoot({ monland, id, opens }: { monland: Monland; id: string; opens: (id: string | null) => void }): ReactNode {
  const { at, draft, changed } = useDraft(id);
  const { busy } = SETUP.use();
  const [no, setNo] = useState<{ why: string; to: typeof draft | undefined } | null>(null);
  const call = useCall(monland);
  if (at === undefined && id !== NEW) {
    return null;
  }
  const name = at?.now.format.name ?? "";
  const save = async () => {
    const { id: saved, why } = await call("format", save_of(id, draft));
    if (saved === undefined) {
      return setNo({ why: why ?? "", to: SETUP.now().drafts.get(id) });
    }
    draft_saved(id, draft, saved);
    monland.note(draft.name.trim() + " is saved.");
    id === NEW && opens(saved);
  };
  const original = async () => {
    const sent = SETUP.now().drafts.get(id);
    const { why } = at?.original === true ? {} : await call("back", { id, version: 0 });
    why === undefined && draft_dropped(id, sent);
    monland.note(why ?? "This format is as it came.");
  };
  const drop = async () => {
    const { why } = await call("drop", { id });
    if (why !== undefined) {
      return monland.note(why);
    }
    draft_set(id, undefined);
    opens(null);
  };
  const refused = no !== null && no.to === draft;
  const said = refused ? no.why : changed && at !== undefined && at.now.n !== draft.n ? "This format changed while you were at it. Saving puts yours in its place, and the other stays among the versions before." : changed ? "Not saved yet." : "";
  return (
    <>
      <p role="status" className={cn("pb-2.5 text-sm text-pretty empty:hidden", refused ? "text-destructive" : "text-muted-foreground")}>{said}</p>
      <div className="flex flex-wrap gap-2">
        {id === NEW ? <Button variant="outline" className={ACT} onClick={() => { draft_set(id, undefined); opens(null); }}>Cancel</Button>
          : at?.shipped === true ? <Button variant="outline" className={ACT} disabled={busy || (at.original && !changed)} onClick={() => void original()}>Back to the original</Button>
            : <Sure title={"Remove " + name + "?"} about="Its versions go with it. The specs written with it stay as they are." verb="Remove" yes={() => void drop()}><Button variant="outline" className={ACT} disabled={busy}>Remove</Button></Sure>}
        <Button className={ACT} disabled={busy || !changed} onClick={() => void save()}>Save</Button>
      </div>
    </>
  );
}
