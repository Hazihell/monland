import { useEffect, useState, type ReactNode } from "react";
import { cn } from "cn";
import { near_since } from "./dates.ts";
import { Icon, ICONS } from "./icons.tsx";
import { closed_why, type File, type Shown } from "./item.ts";
import { button, Button, Textarea } from "./kit.tsx";
import { said } from "./Rows.tsx";
import type { Piece, Send } from "./shared.ts";

type Monland = Piece["monland"];

function Section({ name, children }: { name: string; children: ReactNode }): ReactNode {
  return (
    <section className="mt-5">
      <h2 className="font-sans text-sm font-semibold text-muted-foreground tabular-nums">{name}</h2>
      <div className="mt-1 text-pretty wrap-anywhere">{children}</div>
    </section>
  );
}

function Picture({ picture: { name, url }, view }: { picture: File; view: Monland["view"] }): ReactNode {
  return (
    <figure className="min-w-0">
      <button type="button" className="block w-full overflow-hidden rounded-2xl border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/30" aria-label={"Open " + name} onClick={(ev) => { const img = ev.currentTarget.querySelector("img"); img !== null && view(img); }}><img data-picture src={url} alt={name} className="max-h-80 w-full object-contain" /></button>
      <figcaption className="mt-1 text-sm text-muted-foreground">{name}</figcaption>
    </figure>
  );
}

function Look({ monland, look: { name, url } }: { monland: Monland; look: File }): ReactNode {
  return url.startsWith("/")
    ? <p className="mt-2"><monland.Markdown line text={"[" + name.replace(/[[\]\\]/g, "\\$&") + "](" + url + ")"} /></p>
    : <a href={url} target="_blank" rel="noopener" className={cn(button({ variant: "outline", size: "lg" }), "mt-2 h-auto min-h-11 max-w-full py-1.5 whitespace-normal wrap-anywhere")}>{name}<Icon d={ICONS.OUT} /></a>;
}

// what the user judges a task by, what they said of it last on top
export function CheckPart({ monland, item: { check = {}, said: words = [], state, closed } }: { monland: Monland; item: Shown }): ReactNode {
  const last = words.at(-1);
  const nothing = closed_why(closed);
  const { changed, where, look, untested, pictures = [] } = state === "check" || state === "done" ? check : {};
  return (
    <>
      {last === undefined ? null : <Section name={"You said, " + near_since(last.at)}><p className="whitespace-pre-line">{last.why}</p></Section>}
      {changed === undefined ? null : (
        <Section name="What changed">
          <monland.Markdown text={changed} />
          {pictures.length === 0 ? null : <div className="mt-3 grid grid-cols-2 gap-3 sm:max-w-md">{pictures.map((p) => <Picture key={p.url + p.name} picture={p} view={monland.view} />)}</div>}
        </Section>
      )}
      {where === undefined && look === undefined ? null : (
        <Section name="Where to look">
          {where === undefined ? null : <monland.Markdown text={where} />}
          {look === undefined ? null : <Look monland={monland} look={look} />}
        </Section>
      )}
      {untested === undefined ? null : <Section name="Not tested"><monland.Markdown text={untested} /></Section>}
      {nothing === undefined ? null : <Section name="Nothing to check"><p>{nothing}</p></Section>}
    </>
  );
}

// what the user began to say of it, on this device till it is sent or dropped
const place = (mon: string, id: number) => "monland.todo." + mon + "." + id + ".why";

export const has_words = (mon: string, id: number): boolean => localStorage.getItem(place(mon, id)) !== null;

export function CheckFoot({ monland, item, send }: { monland: Monland; item: Shown; send: Send }): ReactNode {
  const { id, state } = item;
  const judged = state === "check" || state === "done";
  const at = place(monland.mon.id, id);
  const [words, setWords] = useState(() => localStorage.getItem(at));
  const [busy, setBusy] = useState(false);
  const keep = (now: string | null) => {
    now === null ? localStorage.removeItem(at) : localStorage.setItem(at, now);
    setWords(now);
  };
  const during = (does: Promise<unknown>) => {
    setBusy(true);
    void does.then(() => setBusy(false));
  };
  const not_right = () => during(monland.call("wrong", { id, why: words ?? "" }).then(() => keep(null), () => {}));
  // its state changes a moment before the send is over
  const late = !judged && !busy;
  // sent from another page, or the reply to it was lost
  const over = late && words !== null && item.said?.at(-1)?.why === words.trim();
  useEffect(() => {
    if (over) {
      localStorage.removeItem(at);
    }
  }, [at, over]);
  if (late && (words === null || over)) {
    return null;
  }
  const two = "grid grid-cols-2 gap-2";
  return (
    <footer className="-mx-5.5 border-t border-border px-5.5 pt-3 pb-1.5">
      {words !== null ? (
        <>
          {!late ? null : <p className="pb-2.5 text-sm text-pretty text-muted-foreground">This is being worked on again, so your words weren't sent.</p>}
          <Textarea aria-label="What isn't right" placeholder="What isn't right?" rows={1} maxLength={4000} readOnly={busy} autoFocus={words === ""} className="mb-2.5 max-h-[30dvh]" value={words} onChange={(ev) => keep(ev.target.value)} />
          <div className={two}>
            <Button variant="outline" className="h-11" onClick={() => keep(null)}>Back</Button>
            {!late ? <Button className="h-11 data-disabled:opacity-50" data-press={"not right " + id} disabled={busy || words.trim() === ""} focusableWhenDisabled onClick={not_right}><Icon d={ICONS.UP} />Send to {monland.mon.name}</Button>
              : <Button className="h-11" onClick={() => { monland.add({ ...said(item), answer: words }); keep(null); }}><Icon d={ICONS.CHAT} />Add to chat</Button>}
          </div>
        </>
      ) : state === "done" ? <Button variant="outline" className="h-11" onClick={() => keep("")}>Not right after all</Button> : (
        <div className={two}>
          <Button variant="outline" className="h-11" onClick={() => keep("")}>Not right</Button>
          <Button className="h-11 data-disabled:opacity-50" data-press={"done " + id} disabled={busy} focusableWhenDisabled onClick={() => during(send({ action: "update", items: [{ id, state: "done" }] }))}><Icon d={ICONS.CHECK} />Done</Button>
        </div>
      )}
    </footer>
  );
}
