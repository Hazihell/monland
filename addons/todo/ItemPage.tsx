import { cn } from "cn";
import { CheckFoot, CheckPart, has_words } from "./CheckPart.tsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { before, near_minute } from "./dates.ts";
import { draft_of, Edit, NO_DRAFT } from "./Edit.tsx";
import { history_drop } from "./History.tsx";
import { Icon, ICONS } from "./icons.tsx";
import { spec_stand, spec_waits, type Ask, type File as ItemFile, type Shown } from "./item.ts";
import { Blank, Button, Hint, No } from "./kit.tsx";
import { said, Tick, ToChat } from "./Rows.tsx";
import { useOpened, useOpening, type Piece } from "./shared.ts";
import { SpecPart, type Say } from "./SpecPart.tsx";
import { details_after } from "./title.ts";
import { useGone } from "./typed.ts";
import { Fold, LinkRow, WorkPart } from "./WorkPart.tsx";

type At = { piece: Piece; id: number };

const PICTURE = /\.(png|jpeg|gif|webp|svg)$/;
const PLAYED = /\.(mp4|webm|mov|mp3|m4a|aac|ogg|opus|wav|weba|html)$/;

const SIZES = new Map<string, Promise<string>>();

async function size_ask(url: string): Promise<string> {
  const res = await fetch(url, { headers: { range: "bytes=0-0" } }).catch(() => null);
  res?.body?.cancel().catch(() => {});
  const total = /\/(\d+)$/.exec(res?.headers.get("content-range") ?? "")?.[1] ?? (res?.ok === true ? res.headers.get("content-length") : null);
  if (total == null) {
    return "";
  }
  const units = ["B", "KB", "MB", "GB"];
  const k = Math.min(units.length - 1, Math.max(0, Math.floor(Math.log(Math.max(Number(total), 1)) / Math.log(1024))));
  const n = Number(total) / 1024 ** k;
  return (k === 0 ? total : n >= 100 ? n.toFixed(0) : n.toFixed(1)) + " " + units[k];
}

function useSize(url: string): string {
  const [text, setText] = useState("");
  useEffect(() => {
    const got = SIZES.get(url) ?? size_ask(url);
    SIZES.set(url, got);
    void got.then(setText);
  }, [url]);
  return text;
}

const OPENS = "absolute inset-0 z-10 outline-none";

function File({ file, view }: { file: ItemFile; view: Piece["monland"]["view"] }): ReactNode {
  const img = useRef<HTMLImageElement>(null);
  const size = useSize(file.url);
  const picture = PICTURE.test(file.url);
  return (
    <div className="relative flex w-full max-w-full min-w-40 shrink-0 items-center gap-2 rounded-3xl border border-border bg-card p-2 text-sm text-card-foreground transition-colors focus-within:ring-1 focus-within:ring-ring/30 hover:bg-muted/50 sm:w-auto">
      <div className="relative flex aspect-square w-10 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-muted text-foreground">{picture ? <img ref={img} data-picture src={file.url} alt={file.name} className="aspect-square w-full object-cover" /> : <Icon d={ICONS.PAPER} />}</div>
      <div className="max-w-full min-w-0 flex-1 leading-tight">
        <span className="block max-w-full min-w-0 truncate font-medium">{file.name}</span>
        <span className="mt-0.5 block min-h-lh max-w-full min-w-0 truncate text-xs text-muted-foreground">{size}</span>
      </div>
      {picture
        ? <button type="button" className={OPENS} aria-label={"Open " + file.name} onClick={() => img.current !== null && view(img.current)} />
        : <a className={OPENS} aria-label={"Open " + file.name} href={file.url} {...(PLAYED.test(file.url) ? { target: "_blank", rel: "noopener" } : { download: file.name })} />}
    </div>
  );
}

const TOP = "todo-top";
const NO_ASKS: Ask[] = [];

function standing({ state, since, closed }: Shown, mon: string): { is: string; since: string } | null {
  if (state === "done" && closed !== undefined) {
    return { is: "Done", since: "at" in closed ? "by " + (closed.by === "user" ? "you" : mon) + ", " + near_minute(closed.at) : before(closed.before) };
  }
  if (state === "check" && since !== undefined) {
    return { is: "To check", since: "since " + near_minute(since) };
  }
  return state === "doing" && since !== undefined ? { is: "Doing", since: "since " + near_minute(since) } : null;
}

export function ItemPage({ piece, id }: At): ReactNode {
  const { monland } = piece;
  const opened = useOpened(piece, id);
  const { shown, item, gone, read, send, set } = opened;
  useOpening(piece, id, opened);
  const asks = item?.spec !== undefined && item.state !== "done" && spec_waits(item.spec) !== null;
  // stays open as it is answered
  const [asked, setAsked] = useState(asks);
  if (asks && !asked) {
    setAsked(true);
  }
  const key = monland.mon.id + "/" + id;
  const left = useGone(key, item?.spec?.$ === "approved" ? item.spec.asks : NO_ASKS).length > 0;
  const say: Say = (answer) => monland.call("answer", { item: id, ...answer }).then(() => true, () => false);
  if (shown === undefined) {
    return gone ? <Blank>This task is gone.</Blank> : null;
  }
  const stands = standing(shown, monland.mon.name);
  const note = details_after(shown.ask, item?.note);
  const over = shown.state === "done";
  // how it was asked for is folded under what came of it
  const judged = item?.check?.changed !== undefined && (over || item.state === "check");
  const made = over || shown.state === "check";
  const details = note === undefined && item?.files === undefined ? null : (
    <>
      {note === undefined ? null : <div className="text-pretty wrap-anywhere"><monland.Markdown text={note} /></div>}
      {item?.files === undefined ? null : <div className="grid grid-cols-2 gap-2 not-first:mt-3.5 sm:flex sm:flex-wrap">{item.files.map((f) => <File key={f.url + f.name} file={f} view={monland.view} />)}</div>}
    </>
  );
  const work = item?.work ?? [];
  const spec = item?.spec === undefined || read === null ? null : <SpecPart monland={monland} item={key} spec={item.spec} say={say} over={over} bare={!asks} read={read} setRead={(what) => set({ read: what })} />;
  return (
    <>
      <div id={TOP} className="-ms-3 -mt-1 flex scroll-mt-20 items-start">
        <Tick item={shown} send={send} />
        <div className="min-w-0 flex-1 pt-1.5">
          <h1 className="text-2xl/8 font-extrabold tracking-[-0.025em] wrap-anywhere"><monland.Markdown line text={shown.text} /><No id={id} /></h1>
          {shown.ask === undefined ? null : <p className="mt-1 text-pretty wrap-anywhere text-act-ink"><monland.Markdown line text={shown.ask} /></p>}
          {stands === null ? null : <p className="mt-1 text-sm text-muted-foreground tabular-nums"><b className={cn("font-semibold", shown.state === "doing" ? "text-act-ink" : "text-foreground")}>{stands.is}</b> {stands.since}</p>}
        </div>
      </div>
      {item === undefined ? null : <CheckPart monland={monland} item={item} />}
      {judged ? null : <div className="mt-3.5 empty:hidden">{details}</div>}
      {shown.check !== undefined && shown.state !== "waiting" ? null : <div className="mt-3.5 empty:hidden"><monland.Answers wait={String(id)} /></div>}
      {asks ? spec : null}
      {work.length === 0 || made ? null : <WorkPart monland={monland} work={work} over={false} />}
      <div className="mt-6 divide-y divide-border border-y border-border empty:hidden">
        {judged && details !== null ? <Fold name="Details" end="">{details}</Fold> : null}
        {asks || item?.spec === undefined || spec === null ? null : <Fold name="Spec" end={spec_stand(item.spec, over).says} open={asked || left}>{spec}</Fold>}
        {work.length === 0 || !made ? null : <WorkPart monland={monland} work={work} over />}
        {item?.links?.map((l) => <LinkRow key={l.url} monland={monland} {...l} />)}
      </div>
    </>
  );
}

export function ItemHead({ piece, id }: At): ReactNode {
  const { monland } = piece;
  const { shown, send, editing, set } = useOpened(piece, id);
  const [draft, setDraft] = useState(NO_DRAFT);
  return (
    <>
      <span className="flex-1" />
      {shown === undefined ? null : (
        <>
          <Hint text="Edit the text"><Button variant="outline" size="icon-lg" className="text-muted-foreground" aria-label="Edit the text" onClick={() => { setDraft(draft_of(shown)); set({ editing: true }); }}><Icon d={ICONS.PENCIL} className="size-5" /></Button></Hint>
          <ToChat monland={monland} item={shown} variant="outline" />
        </>
      )}
      <Edit open={editing} draft={draft} set={setDraft} item={shown} send={send} close={() => set({ editing: false })} removed={() => { history_drop(id); monland.go("", { back: true }); }} />
    </>
  );
}

// the yes is to what the page shows: with no page there is nothing to approve
export function ItemFoot({ piece, id }: At): ReactNode {
  const { monland } = piece;
  const { item, read, set, send } = useOpened(piece, id);
  const [busy, setBusy] = useState(false);
  if (item?.state === "check" || item?.state === "done") {
    return <CheckFoot key={id} monland={monland} item={item} send={send} />;
  }
  if (item?.spec?.$ !== "asked" || read === null) {
    return item !== undefined && has_words(monland.mon.id, id) ? <CheckFoot key={id} monland={monland} item={item} send={send} /> : null;
  }
  const { spec } = item;
  const fresh = !read.has(spec.id);
  const approve = () => {
    setBusy(true);
    void monland.call("answer", { item: id, id: spec.id, yes: true }).catch(() => {}).then(() => setBusy(false));
  };
  return (
    <footer className="-mx-5.5 border-t border-border px-5.5 pt-3 pb-1.5">
      <p className="pb-2.5 text-sm text-pretty text-muted-foreground">{fresh ? "The spec changed while you had it open." : "After your yes, no line changes without a new yes from you."}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" className="h-11" onClick={() => monland.add(said(item))}>Ask for a change</Button>
        {fresh
          ? <Button className="h-11" data-press={"read " + spec.id} onClick={() => { set({ read: spec.id }); document.getElementById(TOP)?.scrollIntoView({ block: "start" }); }}>Read it again</Button>
          : <Button className="h-11 data-disabled:opacity-50" data-press={"approve " + spec.id} disabled={busy} focusableWhenDisabled onClick={approve}>Approve</Button>}
      </div>
    </footer>
  );
}
