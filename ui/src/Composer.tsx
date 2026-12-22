import { ArrowUpIcon, CaretDownIcon, CheckIcon, FileIcon, ListChecksIcon, MicrophoneIcon, PlusIcon, StopIcon, WarningIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import * as View from "./view.ts";
import type { Slash } from "../../protocol/app.ts";
import { ext_kind, media_ext, media_kind, size_show } from "../../lib/media.ts";
import { get, parse, str } from "../../lib/json.ts";
import { useStep } from "./Back.tsx";
import { act, holds, note, useMonhive, voice } from "./monhive.ts";
import { useGone, useLeaving } from "./leaving.ts";
import { answer_taken, ref_drop, ref_md, refs_clear, useAnswer, useRefs } from "./refs.ts";
import { viewer_open } from "./Viewer.tsx";

// on a phone Enter is a new line: its keyboard has no Shift+Enter
const TOUCH = matchMedia("(pointer: coarse)").matches;
// with a mouse the box stays open: no keyboard takes its room
const FULL = matchMedia("(hover: hover) and (pointer: fine)").matches;

const FAILED = "A file didn't upload: remove it, then send.";

// the longest a phone's keyboard takes to go down and give the page back its
// height, in ms; past it the picker opens all the same
const SETTLE = 2000;

const MODES: Array<[string, string]> = [
  ["Standard", "Each message is summarized for the mon's memory. Cheapest, good for long working sessions."],
  ["Conversation", "Messages stay word for word in the mon's view until you switch back. Costs more per turn."],
];

type Item = { key: number; name: string; kind: string; size: number; state: "up" | "ok" | "bad"; part: number; url: string; peek: string };

let KEYS = 0;

// a press on one of the box's buttons, or in its menu, leaves the caret in
// the text: the keyboard stays up, and the box does not move under the finger
function hold(ev: MouseEvent): void {
  if (ev.target instanceof Element && ev.target.closest("input") === null && ev.target.closest("button, [role=menu]") !== null) {
    ev.preventDefault();
  }
}

// a phone's keyboard hidden by its own key leaves the text focused, and the
// next tap on the box would bring it back: the text lets go of the focus
// instead, as the page grows back to its height (a turned phone changes its
// width too)
function useLetGo(area: React.RefObject<HTMLTextAreaElement | null>): void {
  useEffect(() => {
    if (!TOUCH) {
      return undefined;
    }
    let tall = innerHeight;
    let wide = innerWidth;
    const resized = () => {
      if (innerHeight > tall + 100 && innerWidth === wide && document.activeElement === area.current) {
        area.current?.blur();
      }
      tall = innerHeight;
      wide = innerWidth;
    };
    addEventListener("resize", resized);
    return () => removeEventListener("resize", resized);
  }, [area]);
}

function answer_of(xhr: XMLHttpRequest): { url: string } | { error: string } {
  const out = parse(xhr.responseText);
  const url = str(get(out, "url"));
  if (url !== undefined) {
    return { url };
  }
  const why = str(get(out, "error")) ?? (xhr.status === 0 ? "Can't reach Monhive." : "HTTP " + xhr.status);
  return { error: "Could not upload: " + why };
}

function md_of(item: Item): string {
  return (media_kind(item.url) === null ? "" : "!") + "[" + item.name + "](" + item.url + ")";
}

// the sound's level as bars that move left, with the time recorded
function Meter({ stream }: { stream: MediaStream }): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const audio = new AudioContext();
    const probe = audio.createAnalyser();
    audio.createMediaStreamSource(stream).connect(probe);
    const buf = new Uint8Array(probe.fftSize);
    const levels: number[] = [];
    const start = performance.now();
    let frame = requestAnimationFrame(function draw(now) {
      const el = canvas.current;
      const pen = el?.getContext("2d");
      if (el == null || pen == null) {
        return;
      }
      probe.getByteTimeDomainData(buf);
      const power = buf.reduce((sum, b) => sum + ((b - 128) / 128) ** 2, 0) / buf.length;
      const slot = Math.floor((now - start) / 50);
      levels[slot] = Math.max(levels[slot] ?? 0, Math.min(1, Math.sqrt(power) * 5));
      setSecs(Math.floor((now - start) / 1000));
      const dpr = devicePixelRatio;
      const w = (el.width = el.clientWidth * dpr);
      const h = (el.height = el.clientHeight * dpr);
      pen.fillStyle = getComputedStyle(el).color;
      for (let i = 0; i * 5 * dpr < w && slot - i >= 0; i++) {
        const bar = Math.max(2 * dpr, (levels[slot - i] ?? 0) * h);
        pen.beginPath();
        pen.roundRect(w - (i + 1) * 5 * dpr, (h - bar) / 2, 3 * dpr, bar, dpr);
        pen.fill();
      }
      frame = requestAnimationFrame(draw);
    });
    return () => {
      cancelAnimationFrame(frame);
      void audio.close();
    };
  }, [stream]);
  return (
    <div className="voice" role="status" aria-label="Recording">
      <canvas ref={canvas} />
      <span>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span>
    </div>
  );
}

// an effort typed as its vendor names it, where the vendor tells none
function Level(): ReactNode {
  const [text, setText] = useState("");
  const set = () => {
    if (text.trim() !== "") {
      act({ $: "Move", move: "effort", to: text.trim() });
      setText("");
    }
  };
  // (the box it is in is a form, which Enter would send)
  const key = (ev: KeyboardEvent<HTMLInputElement>) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      set();
      ev.currentTarget.blur();
    }
  };
  return (
    <div className="level">
      <input className="field" aria-label="Other effort" placeholder="Other effort" autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done" value={text} onChange={(ev) => setText(ev.target.value)} onKeyDown={key} />
      {text.trim() === "" ? null : <button type="button" className="pillbtn small" onClick={set}>Set</button>}
    </div>
  );
}

// the model, effort, speed and memory mode of the chat, behind one pill.
// Escape closes it; closed, it stays drawn until it has slid away, and a
// focus in it goes back to the pill
function Knobs({ opener, shut, leaving, gone }: { opener: React.RefObject<HTMLButtonElement | null>; shut: () => void; leaving: boolean; gone: () => void }): ReactNode {
  const knobs = useMonhive((s) => s.knobs);
  const talk = useMonhive((s) => s.talk);
  const used = talk === null ? 0 : View.conversation_percent(talk);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!leaving) {
      const esc = (ev: globalThis.KeyboardEvent) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          shut();
        }
      };
      addEventListener("keydown", esc);
      return () => removeEventListener("keydown", esc);
    }
    if (sheet.current?.contains(document.activeElement)) {
      opener.current?.focus({ preventScroll: true });
    }
    return undefined;
  }, [leaving, shut, opener]);
  useGone(sheet, leaving, gone);
  const knob = (k: View.Knob) => (
    <section key={k.move} className={k.free ? "free" : undefined}>
      <h3>{k.move}</h3>
      <div className={k.move === "model" ? "list" : "seg"}>
        {k.choices.map((c) => (
          <span key={c.to} className="contents">
            {c.vendor === null ? null : <p>{c.vendor}</p>}
            <button type="button" role="menuitemradio" aria-checked={c.here} aria-pressed={c.here} onClick={() => { c.here || act({ $: "Move", move: c.move, to: c.to }); k.move === "model" && shut(); }}>
              <span>{c.text}{c.note === null ? null : <small> {c.note}</small>}</span>
              {c.here && k.move === "model" ? <CheckIcon size={17} weight="bold" /> : null}
            </button>
          </span>
        ))}
      </div>
      {k.free ? <Level /> : null}
    </section>
  );
  const shown = knobs.filter((k) => k.choices.length > 1 || k.free);
  return (
    <div ref={sheet} className={"sheet knobs" + (leaving ? " leaving" : "")} inert={leaving} role="menu" aria-label="Model and memory">
      {shown.filter((k) => k.move !== "model").map(knob)}
      <section>
        <h3>memory</h3>
        <div className="seg">
          {MODES.map(([name], k) => (
            <button key={name} type="button" role="menuitemradio" aria-checked={(talk !== null) === (k === 1)} aria-pressed={(talk !== null) === (k === 1)} onClick={() => (talk !== null) === (k === 1) || act({ $: "Conversation", on: k === 1 })}>{name}</button>
          ))}
        </div>
        <p className="hint">{MODES[talk === null ? 0 : 1][1]}{talk === null ? "" : " Context " + used + "% used."}</p>
      </section>
      {shown.filter((k) => k.move === "model").map(knob)}
    </div>
  );
}

// the skills a / at the start of the text calls, as it is typed: a tap or
// click picks one, and the keys do in the text (Composer's key); closed, it
// stays drawn, its last skills in it, until it has faded
function Slashes({ id, found, on, choose, point, leaving, gone }: { id: string; found: Slash[]; on: number; choose: (s: Slash) => void; point: (k: number) => void; leaving: boolean; gone: () => void }): ReactNode {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.getElementById(id + "-" + on)?.scrollIntoView({ block: "nearest" });
  }, [id, on]);
  useGone(list, leaving, gone);
  return (
    <div ref={list} id={id + "-skills"} className={"sheet slash" + (leaving ? " leaving" : "")} inert={leaving} role="listbox" aria-label="Skills">
      {found.map((s, k) => (
        <button key={s.name} id={id + "-" + k} type="button" role="option" aria-selected={k === on} tabIndex={-1} onClick={() => choose(s)} onPointerMove={(ev) => ev.pointerType === "mouse" && k !== on && point(k)}>
          <span><b>/{s.name}</b>{s.device === "" ? null : <i>{s.device}</i>}</span>
          <small>{s.description}</small>
        </button>
      ))}
    </div>
  );
}

export function Composer({ mon, name }: { mon: string; name: string }): ReactNode {
  const stoppable = useMonhive((s) => s.stoppable);
  const asleep = useMonhive((s) => s.mood === "sleeping");
  const knobs = useMonhive((s) => s.knobs);
  const hearing = useMonhive((s) => s.hearing);
  const skills = useMonhive((s) => s.skills);
  const draft = "monhive.draft." + mon;
  const [text, setText] = useState(() => sessionStorage.getItem(draft) ?? "");
  const [items, setItems] = useState<Item[]>([]);
  const refs = useRefs((s) => s[mon]) ?? [];
  const answer = useAnswer((s) => s[mon]);
  const [had, setHad] = useState<string>();
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [shown, show_knobs, shut] = useStep(mon, "knobs");
  const [menu, gone] = useLeaving(shown);
  const [focused, setFocused] = useState(false);
  // opened with the picker on a phone, the box stays open, its keyboard put
  // away, until the text is touched again or a tap lands outside it
  const [kept, setKept] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLFormElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const unwait = useRef(() => {});
  const file = useRef<HTMLInputElement>(null);
  const ups = useRef(new Map<number, XMLHttpRequest>());
  const rec = useRef<MediaRecorder | null>(null);
  const after = useRef(false);
  const id = useId();
  // the skills the text calls; Escape closes them for the text it was
  // pressed on; at: the one the arrow keys are on
  const [esc, setEsc] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const found = View.slash_find(skills, text);
  const listing = found.length > 0 && esc !== text && stream === null && menu === false;
  const [slashes, faded] = useLeaving(listing);
  const [was, setWas] = useState(text);
  if (listing && was !== text) {
    setWas(text);
  }
  const list = listing ? found : View.slash_find(skills, was);
  const on = Math.min(at, list.length - 1);
  useLetGo(area);
  const blank = text.trim() === "" && items.length === 0 && refs.length === 0;
  const open = FULL || focused || kept || text !== "" || items.length > 0 || refs.length > 0 || stream !== null || menu === "on";
  const lossy = stream !== null || items.length > 0;
  useEffect(() => {
    holds("box", lossy);
    return () => holds("box", false);
  }, [lossy]);
  const hint = name === "" ? View.HINT : "Message " + name;
  const pill = knobs.slice(0, 2).map((k) => k.text).join(" · ");

  const type = (next: string) => {
    setText(next);
    setAt(0);
    sessionStorage.setItem(draft, next);
  };

  if (answer !== had) {
    setHad(answer);
    if (answer !== undefined) {
      type(answer);
    }
  }
  useEffect(() => {
    if (answer === undefined) {
      return;
    }
    answer_taken(mon);
    const el = area.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [mon, answer]);

  const choose = (s: Slash) => {
    type("/" + s.name + " ");
    area.current?.focus();
  };

  const send = (now: Item[] = items) => {
    if (now.some((i) => i.state === "bad")) {
      after.current = false;
      note(FAILED);
      return;
    }
    if (now.some((i) => i.state === "up")) {
      after.current = true;
      note("Sends once uploaded.");
      return;
    }
    after.current = false;
    const said = [text.trim(), [...refs.map((r) => ref_md(mon, r)), ...now.map(md_of)].join("\n")].filter((t) => t !== "").join("\n\n");
    act({ $: "Send", text: said }, () => setText((t) => (t.trim() === "" ? said : t)));
    now.forEach((i) => i.peek !== "" && URL.revokeObjectURL(i.peek));
    type("");
    setItems([]);
    refs_clear(mon);
    TOUCH && area.current?.blur();
  };

  const change = (key: number, to: Partial<Item>) => {
    setItems((all) => {
      const next = all.map((i) => (i.key === key ? { ...i, ...to } : i));
      if (after.current && next.every((i) => i.state === "ok")) {
        queueMicrotask(() => send(next));
      }
      return next;
    });
  };

  const attach = (files: File[]) => {
    const added = files.map((f): Item => {
      const ext = media_ext(f.name);
      const kind = ext !== "" ? ext_kind(ext) ?? "file" : f.type.startsWith("image/") ? "image" : "file";
      return { key: ++KEYS, name: f.name.replace(/[[\]\\\n]/g, "") || "file", kind, size: f.size, state: "up", part: 0, url: "", peek: kind === "image" ? URL.createObjectURL(f) : "" };
    });
    setItems((all) => [...all, ...added]);
    added.forEach((item, k) => {
      const xhr = new XMLHttpRequest();
      ups.current.set(item.key, xhr);
      xhr.open("POST", "/api/media?mon=" + encodeURIComponent(mon) + "&name=" + encodeURIComponent(files[k].name));
      xhr.upload.onprogress = (ev) => change(item.key, { part: ev.lengthComputable ? ev.loaded / ev.total : 0 });
      xhr.onloadend = () => {
        if (ups.current.get(item.key) !== xhr) {
          return;
        }
        ups.current.delete(item.key);
        const out = answer_of(xhr);
        if ("error" in out) {
          note(out.error);
        }
        change(item.key, "url" in out ? { state: "ok", url: out.url } : { state: "bad" });
      };
      xhr.send(files[k]);
    });
  };

  const drop = (item: Item) => {
    ups.current.get(item.key)?.abort();
    ups.current.delete(item.key);
    item.peek !== "" && URL.revokeObjectURL(item.peek);
    setItems((all) => all.filter((i) => i.key !== item.key));
  };

  const heard = (said: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? text.length;
    const gap = /\S$/.test(text.slice(0, at)) ? " " : "";
    type(text.slice(0, at) + gap + said + text.slice(el?.selectionEnd ?? at));
    el?.focus();
  };

  const mic = async () => {
    if (rec.current !== null) {
      rec.current.stop();
      return;
    }
    const got = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
    if (got === null) {
      note("Monhive can't use the microphone.");
      return;
    }
    const made = new MediaRecorder(got, { mimeType: ["audio/webm", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t)) });
    const parts: Blob[] = [];
    made.ondataavailable = (ev) => parts.push(ev.data);
    made.onstop = () => {
      got.getTracks().forEach((track) => track.stop());
      rec.current = null;
      setStream(null);
      void voice(new Blob(parts, { type: made.mimeType })).then((out) => {
        const said = out.text?.trim() ?? "";
        said === "" ? note(out.error ?? "No words heard.") : heard(said);
      });
    };
    area.current?.blur();
    made.start();
    rec.current = made;
    setStream(got);
  };

  const key = (ev: KeyboardEvent) => {
    if (listing && !ev.nativeEvent.isComposing) {
      const step = ev.key === "ArrowDown" ? 1 : ev.key === "ArrowUp" ? -1 : 0;
      const picks = (ev.key === "Enter" && !ev.shiftKey) || (ev.key === "Tab" && !ev.shiftKey);
      if (step !== 0 || picks || ev.key === "Escape") {
        ev.preventDefault();
        if (step !== 0) {
          setAt((on + step + list.length) % list.length);
        } else if (picks) {
          choose(list[on]);
        } else {
          setEsc(text);
        }
        return;
      }
    }
    if (ev.key === "Enter" && !ev.shiftKey && !TOUCH && !ev.nativeEvent.isComposing) {
      ev.preventDefault();
      send();
    }
  };

  const paste = (ev: ClipboardEvent) => {
    if (ev.clipboardData.files.length > 0) {
      ev.preventDefault();
      attach([...ev.clipboardData.files]);
    }
  };

  useEffect(() => {
    const over = (ev: DragEvent) => ev.preventDefault();
    const dropped = (ev: DragEvent) => {
      ev.preventDefault();
      const files = [...(ev.dataTransfer?.files ?? [])];
      files.length > 0 && attach(files);
    };
    document.addEventListener("dragover", over);
    document.addEventListener("drop", dropped);
    return () => {
      document.removeEventListener("dragover", over);
      document.removeEventListener("drop", dropped);
    };
  });

  // on a phone the keyboard goes down first, and the picker opens as the page
  // grows back under it, from where the box has landed: never from where the
  // box was over the keyboard
  const pick = () => {
    unwait.current();
    if (menu === "on") {
      shut();
      return;
    }
    if (!TOUCH || document.activeElement !== area.current) {
      show_knobs();
      return;
    }
    setKept(true);
    area.current?.blur();
    const go = () => {
      unwait.current();
      show_knobs();
    };
    const wait = setTimeout(go, SETTLE);
    addEventListener("resize", go);
    unwait.current = () => {
      clearTimeout(wait);
      removeEventListener("resize", go);
      unwait.current = () => {};
    };
  };
  useEffect(() => () => unwait.current(), []);

  // only once the picker is gone, so the tap that closed it doesn't fold the box
  useEffect(() => {
    if (!kept || menu !== false) {
      return undefined;
    }
    const tapped = (ev: globalThis.MouseEvent) => {
      if (ev.target instanceof Node && box.current !== null && !box.current.contains(ev.target)) {
        setKept(false);
      }
    };
    addEventListener("click", tapped, true);
    return () => removeEventListener("click", tapped, true);
  }, [kept, menu]);

  return (
    <>
      {menu === "on" ? <button type="button" className="veil" aria-label="Close" onMouseDown={hold} onClick={shut} /> : null}
      <form ref={box} className={"box gl" + (open ? " open" : "") + (menu === false ? "" : " up")} onSubmit={(ev) => { ev.preventDefault(); send(); }} onMouseDown={hold} onFocus={() => { setFocused(true); setKept(false); }} onBlur={(ev) => ev.currentTarget.contains(ev.relatedTarget) || setFocused(false)}>
        {menu === false ? null : <Knobs opener={opener} shut={shut} leaving={menu === "leaving"} gone={gone} />}
        {slashes === false ? null : <Slashes id={id} found={list} on={on} choose={choose} point={setAt} leaving={slashes === "leaving"} gone={faded} />}
        <div className="words">
          {items.length + refs.length === 0 ? null : (
            <ul>
              {refs.map((r) => (
                <li key={"ref" + r.id} className="ref" title={r.label}>
                  <ListChecksIcon size={18} />
                  <span>
                    <b>{r.label === "" ? "Todo " + r.id : r.label}</b>
                    <small>Todo {r.id}</small>
                  </span>
                  <button type="button" aria-label={"Remove todo " + r.id} onClick={() => ref_drop(mon, r.id)}><XIcon size={14} weight="bold" /></button>
                </li>
              ))}
              {items.map((item) => (
                <li key={item.key} data-state={item.state} title={item.name} style={{ "--part": item.part.toFixed(2) } as React.CSSProperties}>
                  {item.peek !== "" ? <img src={item.peek} alt={item.name} onClick={(ev) => viewer_open(ev.currentTarget)} /> : item.state === "bad" ? <WarningIcon size={18} weight="fill" /> : <FileIcon size={18} />}
                  <span>
                    <b>{item.name}</b>
                    <small>{item.state === "up" ? Math.round(item.part * 100) + "%" : item.state === "bad" ? "Failed" : size_show(item.size)}</small>
                  </span>
                  <button type="button" aria-label={"Remove " + item.name} onClick={() => drop(item)}><XIcon size={14} weight="bold" /></button>
                </li>
              ))}
            </ul>
          )}
          {stream === null
            ? <textarea ref={area} id={id} rows={1} placeholder={hint} aria-label={hint} aria-autocomplete="list" aria-controls={listing ? id + "-skills" : undefined} aria-activedescendant={listing ? id + "-" + on : undefined} enterKeyHint={TOUCH ? "enter" : "send"} value={text} onChange={(ev) => type(ev.target.value)} onKeyDown={key} onPaste={paste} />
            : <Meter stream={stream} />}
        </div>
        <div className="bar">
          <button type="button" aria-label="Attach files" onClick={() => file.current?.click()}><PlusIcon size={21} weight="bold" /></button>
          <input ref={file} type="file" multiple hidden onChange={(ev) => { attach([...(ev.target.files ?? [])]); ev.target.value = ""; }} />
          <span className="mid">
            <label htmlFor={id} aria-hidden>{hint}</label>
            {pill === "" ? null : <button ref={opener} type="button" className="knob" aria-haspopup="menu" aria-expanded={menu === "on"} onClick={pick}><span>{pill}</span><CaretDownIcon size={12} weight="bold" /></button>}
          </span>
          <button type="button" className={stream === null ? "" : "live"} aria-label={stream === null ? "Dictate" : "Stop recording"} aria-pressed={stream !== null} disabled={hearing} onClick={() => void mic()}>
            {stream === null ? <MicrophoneIcon size={21} /> : <StopIcon size={17} weight="fill" />}
          </button>
          {blank && stoppable
            ? <button type="submit" className={"snd" + (asleep ? " rest" : "")} aria-label="Stop"><StopIcon size={18} weight="fill" /></button>
            : <button type="submit" className={"snd" + (asleep ? " rest" : "")} aria-label="Send" disabled={blank}><ArrowUpIcon size={20} weight="bold" /></button>}
        </div>
      </form>
    </>
  );
}
