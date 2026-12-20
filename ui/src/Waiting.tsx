import { CaretDownIcon, ChatCircleTextIcon, CheckIcon } from "@phosphor-icons/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useId, useState, type ReactNode } from "react";
import { text_of } from "../../lib/json.ts";
import * as Md from "../../lib/md.ts";
import type { Item } from "../../Todo.ts";
import { post } from "../../lib/post.ts";
import type * as App from "../../protocol/app.ts";
import { Face } from "./Avatar.tsx";
import { Back } from "./Back.tsx";
import { Blocks, short_links, Spans } from "./Markdown.tsx";
import { note, useMontroop } from "./Montroop.ts";
import { ref_add } from "./Refs.ts";
import { useNow } from "./Works.tsx";

const MINUTE = 60e3;

type WaitingItem = { agent: string; name: string; picture: string; w: App.Waiting };

const key = (h: WaitingItem) => h.agent + "/" + h.w.id;

const todo_url = (agent: string) => "/api/agents/" + agent + "/todo";

function Age({ since }: { since: number }): ReactNode {
  const m = Math.floor((useNow(true) - since) / MINUTE);
  return <small>{m < 1 ? "just now" : (m < 60 ? m + "m" : m < 1440 ? Math.floor(m / 60) + "h" : Math.floor(m / 1440) + "d") + " ago"}</small>;
}

function useAdd(agent: string): (w: { id: number; text: string }, answer?: string) => void {
  const navigate = useNavigate();
  return (w, answer) => {
    ref_add(agent, w, answer);
    void navigate({ to: "/a/$agent", params: { agent } });
  };
}

export function Answers({ agent, w, off = false }: { agent: string; w: { id: number; text: string; options?: string[] }; off?: boolean }): ReactNode {
  const add = useAdd(agent);
  return w.options === undefined ? null : (
    <div className="answers" role="group" aria-label="Answers">
      {w.options.map((o, k) => <button key={k} type="button" className="pillbtn" disabled={off} onClick={() => add(w, o)}>{o}</button>)}
    </div>
  );
}

export function ToChat({ agent, w, off = false }: { agent: string; w: { id: number; text: string }; off?: boolean }): ReactNode {
  const add = useAdd(agent);
  return <button type="button" className="round to-chat" aria-label="Add to chat" title="Add to chat" disabled={off} onClick={() => add(w)}><ChatCircleTextIcon size={20} /></button>;
}

function Card({ h, handled, tick }: { h: WaitingItem; handled: boolean; tick: () => void }): ReactNode {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null | undefined>(undefined);
  const flip = () => {
    setOpen(!open);
    if (!open && typeof text !== "string") {
      setText(undefined);
      void post(todo_url(h.agent), { action: "show" }).then((out) => setText(out.ok === true ? (out.todo as Item[]).find((i) => i.id === h.w.id)?.note ?? "" : null));
    }
  };
  return (
    <article className={"waited" + (handled ? " handled" : "")} aria-labelledby={id}>
      <div onClick={(ev) => h.w.noted && !(ev.target instanceof Element && ev.target.closest("a, button") !== null) && flip()}>
        <p id={id}><Spans x={short_links(Md.md_spans(h.w.text))} /></p>
        <p className="meta">
          <Age since={h.w.since} />
          {h.w.noted ? <button type="button" aria-expanded={open} onClick={flip}>Note<CaretDownIcon size={13} weight="bold" /></button> : null}
          <ToChat agent={h.agent} w={h.w} off={handled} />
          <button type="button" className="round tick" aria-label="Done" aria-pressed={handled} disabled={handled} onClick={tick}><CheckIcon size={20} /></button>
        </p>
      </div>
      {!open ? null : (
        <div className="prose">
          {text === undefined ? <p className="text-mid">…</p> : text === null ? <p className="text-mid">Could not read the note.</p> : <Blocks x={Md.md_parse(text)} />}
        </div>
      )}
      <Answers agent={h.agent} w={h.w} off={handled} />
    </article>
  );
}

export function Waiting(): ReactNode {
  const team = useMontroop((s) => s.team);
  const live = team.filter((m) => m.archived === 0).flatMap((m) => m.waits.map((w): WaitingItem => ({ agent: m.id, name: m.name, picture: m.picture, w })));
  const [kept, setKept] = useState(() => new Map<string, WaitingItem>());
  const [ticked, setTicked] = useState(() => new Set<string>());
  const fresh = live.filter((h) => JSON.stringify(kept.get(key(h))) !== JSON.stringify(h));
  if (fresh.length > 0) {
    setKept(new Map([...kept, ...fresh.map((h): [string, WaitingItem] => [key(h), h])]));
  }
  const waiting = new Set(live.map(key));
  const mons = new Map<string, WaitingItem[]>();
  for (const h of [...kept.values()].sort((a, b) => a.w.since - b.w.since)) {
    mons.set(h.agent, [...(mons.get(h.agent) ?? []), h]);
  }
  const tick = (h: WaitingItem) => {
    setTicked((all) => new Set(all).add(key(h)));
    void post(todo_url(h.agent), { action: "update", items: [{ id: h.w.id, state: "done" }] }).then((out) => {
      if (out.ok !== true) {
        note(text_of(out.error, "Could not tick it."));
        setTicked((all) => new Set([...all].filter((k) => k !== key(h))));
      }
    });
  };
  return (
    <section className="page">
      <header className="head">
        <Back to="/" label="Back to your mons" />
        <h1>Waiting on you</h1>
      </header>
      <div className="scroll">
        {mons.size === 0 ? <p className="lede">Nothing waits on you. What a mon needs from you, an answer, a decision or an approval, shows here.</p> : null}
        {[...mons].map(([agent, items]) => (
          <div key={agent} role="group" aria-label={items[0].name} className="waits">
            <Link to="/a/$agent" params={{ agent }}>
              <Face picture={items[0].picture} id={agent} size={32} />
              <b>{items[0].name}</b>
            </Link>
            {items.map((h) => <Card key={key(h)} h={h} handled={!waiting.has(key(h)) || ticked.has(key(h))} tick={() => tick(h)} />)}
          </div>
        ))}
      </div>
    </section>
  );
}
