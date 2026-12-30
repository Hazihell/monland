import { ArrowUpIcon, CaretDownIcon, MicrophoneIcon, PlusIcon, StopIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import * as View from "./view.ts";
import type { Slash } from "../../protocol/app.ts";
import { Pick } from "../../lib/pick.ts";
import { useStep } from "./Back.tsx";
import { caret_at, draft_attach, draft_of, draft_put, draft_send, refs_moved, useDrafts } from "./draft.ts";
import {
  Button,
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
  Input, InputGroup, InputGroupAddon, InputGroupButton,
} from "./kit/kit.ts";
import { act, holds, note, useMonland, voice } from "./monland.ts";
import { useGone, useLeaving } from "./leaving.ts";
import { Text } from "./Text.tsx";

// on a phone Enter is a new line: its keyboard has no Shift+Enter
const TOUCH = matchMedia("(pointer: coarse)").matches;
// with a mouse the box stays open: no keyboard takes its room
const FULL = matchMedia("(hover: hover) and (pointer: fine)").matches;

// the longest a phone's keyboard takes to go down and give the page back its
// height, in ms; past it the picker opens all the same
const SETTLE = 2000;

const MODES: Array<[string, string]> = [
  ["Standard", "Each message is summarized for the mon's memory. Cheapest, good for long working sessions."],
  ["Conversation", "Messages stay word for word in the mon's view until you switch back. Costs more per turn."],
];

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
    <div className="flex h-11 items-center gap-3 px-3 text-act-ink" role="status" aria-label="Recording">
      <canvas ref={canvas} className="h-7 min-w-0 flex-1" />
      <span className="text-sm text-muted-foreground tabular-nums">{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span>
    </div>
  );
}

function Level(): ReactNode {
  const [text, setText] = useState("");
  const set = () => {
    if (text !== "") {
      act({ $: "Move", move: "effort", to: text });
      setText("");
    }
  };
  const key = (ev: KeyboardEvent<HTMLInputElement>) => {
    // the menu's own keys walk it and find an item by its first letters
    if (ev.key !== "Escape") {
      ev.stopPropagation();
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      set();
      ev.currentTarget.blur();
    }
  };
  return (
    <div className="flex flex-[1_1_11rem] items-center gap-1.5">
      <Input aria-label="Other effort" placeholder="Other effort" autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done" value={text} onChange={(ev) => setText(Pick.effort_text(ev.target.value))} onKeyDown={key} />
      {text === "" ? null : <Button size="sm" variant="secondary" onClick={set}>Set</Button>}
    </div>
  );
}

const BESIDE = "min-w-0 max-w-full flex-1 basis-auto justify-center px-2 text-sm text-muted-foreground pointer-coarse:min-h-11 data-checked:bg-accent data-checked:text-foreground *:data-[slot$=indicator]:hidden hover:bg-accent";

const PART = "pb-1 font-semibold text-foreground";

// the model, effort, speed and memory mode of the chat, over the box
function Knobs({ box }: { box: React.RefObject<HTMLElement | null> }): ReactNode {
  const knobs = useMonland((s) => s.knobs);
  const talk = useMonland((s) => s.talk);
  const shown = knobs.filter((k) => k.choices.length > 1 || k.free);
  const model = shown.find((k) => k.move === "model");
  const move = (k: View.Knob) => (to: string) => k.choices.some((c) => c.here && c.to === to) || act({ $: "Move", move: k.move, to });
  const here = (k: View.Knob) => k.choices.find((c) => c.here)?.to ?? "";
  const memory = talk === null ? 0 : 1;
  return (
    <DropdownMenuContent side="top" sideOffset={8} anchor={box} className="flex max-h-[min(31rem,var(--available-height))] max-w-md flex-col *:shrink-0" aria-label="Model and memory">
      {shown.filter((k) => k !== model).map((k) => (
        <DropdownMenuRadioGroup key={k.move} className="flex flex-wrap gap-1 pb-1.5" value={here(k)} onValueChange={move(k)}>
          <DropdownMenuLabel className={cn(PART, "w-full capitalize")}>{k.move}</DropdownMenuLabel>
          {k.choices.map((c) => <DropdownMenuRadioItem key={c.to} value={c.to} tabIndex={c.here ? 0 : -1} className={BESIDE}><span className="truncate">{c.text}{c.note === null ? null : <small> {c.note}</small>}</span></DropdownMenuRadioItem>)}
          {k.free ? <Level /> : null}
        </DropdownMenuRadioGroup>
      ))}
      <DropdownMenuRadioGroup className="flex flex-wrap gap-1 pb-1.5" value={memory} onValueChange={(to: number) => to === memory || act({ $: "Conversation", on: to === 1 })}>
        <DropdownMenuLabel className={cn(PART, "w-full")}>Memory</DropdownMenuLabel>
        {MODES.map(([name], k) => <DropdownMenuRadioItem key={name} value={k} className={BESIDE}>{name}</DropdownMenuRadioItem>)}
        <p className="px-3 pt-1 text-xs text-muted-foreground">{MODES[memory][1]}{talk?.meter ? " Context " + View.conversation_percent(talk.meter) + "% used." : ""}</p>
      </DropdownMenuRadioGroup>
      {model === undefined ? null : (
        <DropdownMenuRadioGroup className="flex min-h-28 shrink! flex-col" value={here(model)} onValueChange={move(model)}>
          <DropdownMenuLabel className={PART}>Model</DropdownMenuLabel>
          <div className="min-h-0 scroll-fade overflow-y-auto overscroll-contain">
            {[...Map.groupBy(model.choices, (c) => c.vendor)].map(([vendor, choices]) => (
              <DropdownMenuGroup key={vendor}>
                <DropdownMenuLabel className="pt-1.5 pb-1">{vendor}</DropdownMenuLabel>
                {choices.map((c) => <DropdownMenuRadioItem key={c.to} value={c.to} closeOnClick className="pointer-coarse:min-h-11 hover:bg-accent data-checked:bg-accent data-checked:text-act-ink"><span>{c.text}{c.note === null ? null : <small className="text-muted-foreground"> {c.note}</small>}</span></DropdownMenuRadioItem>)}
              </DropdownMenuGroup>
            ))}
          </div>
        </DropdownMenuRadioGroup>
      )}
    </DropdownMenuContent>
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
    <div ref={list} id={id + "-skills"} className={cn("absolute inset-x-0 bottom-full z-4 mb-2 grid max-h-[min(31rem,62dvh)] overflow-y-auto overscroll-contain rounded-3xl bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-foreground/5 duration-100 dark:ring-foreground/20", leaving ? "animate-out fill-mode-forwards fade-out-0" : "animate-in fade-in-0")} inert={leaving} role="listbox" aria-label="Skills">
      {found.map((s, k) => (
        <button key={s.name} id={id + "-" + k} type="button" role="option" className="grid min-h-11 gap-0.5 rounded-2xl px-3 py-2 text-left aria-selected:bg-accent" aria-selected={k === on} tabIndex={-1} onClick={() => choose(s)} onPointerMove={(ev) => ev.pointerType === "mouse" && k !== on && point(k)}>
          <span className="flex items-baseline gap-2"><b className="truncate font-medium">/{s.name}</b>{s.device === "" ? null : <span className="shrink-0 text-xs text-muted-foreground">{s.device}</span>}</span>
          <span className="line-clamp-2 text-sm text-muted-foreground">{s.description}</span>
        </button>
      ))}
    </div>
  );
}

export function Composer({ mon, name }: { mon: string; name: string }): ReactNode {
  const stoppable = useMonland((s) => s.stoppable);
  const asleep = useMonland((s) => s.mood === "sleeping");
  const knobs = useMonland((s) => s.knobs);
  const hearing = useMonland((s) => s.hearing);
  const skills = useMonland((s) => s.skills);
  const { text } = useDrafts((s) => s[mon]) ?? draft_of(mon);
  const needs = useMonland((s) => s.pieces.find((piece) => piece.needs));
  useEffect(() => {
    needs !== undefined && refs_moved(mon, needs);
  }, [mon, needs]);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [shown, show_knobs, shut] = useStep(mon, "knobs");
  const [focused, setFocused] = useState(false);
  // opened with the picker on a phone, the box stays open, its keyboard put
  // away, until the text is touched again or a tap lands outside it
  const [kept, setKept] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLFormElement>(null);
  const unwait = useRef(() => {});
  const file = useRef<HTMLInputElement>(null);
  // the chip whose file is chosen again
  const over = useRef<number | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const id = useId();
  // the skills the text calls; Escape closes them for the text it was
  // pressed on; at: the one the arrow keys are on
  const [esc, setEsc] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const found = View.slash_find(skills, text);
  const listing = found.length > 0 && esc !== text && stream === null && !shown;
  const [slashes, faded] = useLeaving(listing);
  const [was, setWas] = useState(text);
  if (listing && was !== text) {
    setWas(text);
  }
  const list = listing ? found : View.slash_find(skills, was);
  const on = Math.min(at, list.length - 1);
  useLetGo(area);
  const blank = text.trim() === "";
  const open = FULL || focused || kept || text !== "" || stream !== null || shown;
  const recording = stream !== null;
  useEffect(() => {
    holds("box", recording);
    return () => holds("box", false);
  }, [recording]);
  const hint = name === "" ? View.HINT : "Message " + name;
  const [model, level] = knobs;

  const choose = (s: Slash) => {
    area.current?.focus();
    draft_put(mon, ["/" + s.name + " "], [0, text.length]);
  };

  const send = () => {
    draft_send(mon);
    TOUCH && area.current?.blur();
  };

  const ask = (chip: number | null) => {
    over.current = chip;
    file.current?.click();
  };

  const heard = (said: string) => {
    const el = area.current;
    el?.focus();
    // it is gone when the user has left the chat meanwhile
    const [from, to] = el === null ? [caret_at(mon), caret_at(mon)] : [el.selectionStart, el.selectionEnd];
    draft_put(mon, [(/\S$/.test(draft_of(mon).text.slice(0, from)) ? " " : "") + said], [from, to]);
  };

  const mic = async () => {
    if (rec.current !== null) {
      rec.current.stop();
      return;
    }
    const got = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
    if (got === null) {
      note("Monland can't use the microphone.");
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

  useEffect(() => {
    const dragged = (ev: DragEvent) => ev.preventDefault();
    const dropped = (ev: DragEvent) => {
      ev.preventDefault();
      const files = [...(ev.dataTransfer?.files ?? [])];
      draft_attach(mon, files);
    };
    document.addEventListener("dragover", dragged);
    document.addEventListener("drop", dropped);
    return () => {
      document.removeEventListener("dragover", dragged);
      document.removeEventListener("drop", dropped);
    };
  }, [mon]);

  // on a phone the keyboard goes down first, and the picker opens as the page
  // grows back under it, from where the box has landed: never from where the
  // box was over the keyboard
  const pick = () => {
    unwait.current();
    setKept(true);
    if (!TOUCH || document.activeElement !== area.current) {
      show_knobs();
      return;
    }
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
    if (!kept || shown || drawn) {
      return undefined;
    }
    const tapped = (ev: globalThis.MouseEvent) => {
      if (ev.target instanceof Node && box.current !== null && !box.current.contains(ev.target)) {
        setKept(false);
      }
    };
    addEventListener("click", tapped, true);
    return () => removeEventListener("click", tapped, true);
  }, [kept, shown, drawn]);

  const round = "size-9 in-[.offline]:opacity-45";
  return (
    <form ref={box} className="relative z-2 mx-auto mb-2 w-[calc(100%-2*var(--side))] max-w-(--line)" onSubmit={(ev) => { ev.preventDefault(); send(); }} onMouseDown={hold} onFocus={() => { setFocused(true); setKept((was) => was && document.activeElement !== area.current); }} onBlur={(ev) => ev.currentTarget.contains(ev.relatedTarget) || setFocused(false)}>
      {slashes === false ? null : <Slashes id={id} found={list} on={on} choose={choose} point={setAt} leaving={slashes === "leaving"} gone={faded} />}
      <InputGroup className="bg-card">
        {/* folded a frame after it loses the focus, motion reduced or not: the tap that took it lands where it was meant */}
        <div className={cn("grid w-full grid-cols-[minmax(0,1fr)] transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-[grid-template-rows]! motion-reduce:duration-[0.01ms]!", open ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0")}>
          <div className="min-h-0 overflow-clip">
            <Text mon={mon} area={area} typed={() => setAt(0)} choose={ask} hidden={recording} id={id} placeholder={hint} aria-label={hint} aria-autocomplete="list" aria-controls={listing ? id + "-skills" : undefined} aria-activedescendant={listing ? id + "-" + on : undefined} enterKeyHint={TOUCH ? "enter" : "send"} onKeyDown={key} />
            {stream === null ? null : <Meter stream={stream} />}
          </div>
        </div>
        <InputGroupAddon align="block-end" className="px-2 pb-2">
          <InputGroupButton size="icon-sm" className={round} aria-label="Attach files" onClick={() => ask(null)}><PlusIcon className="size-5" /></InputGroupButton>
          <input ref={file} type="file" multiple hidden onChange={(ev) => { draft_attach(mon, [...(ev.target.files ?? [])], over.current); ev.target.value = ""; }} />
          <span className="grid min-w-0 flex-1 items-center *:col-start-1 *:row-start-1 *:transition-[opacity,translate,visibility] *:duration-200">
            <label htmlFor={id} aria-hidden className={cn("cursor-text truncate px-1.5 text-base leading-9 font-normal", open && "invisible -translate-y-2 opacity-0")}>{hint}</label>
            {knobs.length === 0 ? null : (
              <DropdownMenu highlightItemOnHover={false} open={shown} onOpenChange={(on) => (on ? pick() : shut())} onOpenChangeComplete={setDrawn}>
                <DropdownMenuTrigger render={<InputGroupButton size="sm" className={cn("group max-w-full min-w-0 justify-self-start px-2.5 text-muted-foreground pointer-coarse:h-9 aria-expanded:bg-act/15 aria-expanded:text-foreground dark:aria-expanded:hover:bg-act/15", open ? "in-[.offline]:opacity-45" : "invisible translate-y-1.5 opacity-0")} />}>
                  <span className="truncate">{model.text}</span>
                  <span className="max-w-24 shrink-0 truncate">· {level.text}</span>
                  <CaretDownIcon className="transition-transform group-aria-expanded:rotate-180" />
                </DropdownMenuTrigger>
                <Knobs box={box} />
              </DropdownMenu>
            )}
          </span>
          <InputGroupButton size="icon-sm" variant={stream === null ? "ghost" : "destructive"} className={round} aria-label={stream === null ? "Dictate" : "Stop recording"} aria-pressed={stream !== null} disabled={hearing} onClick={() => void mic()}>
            {stream === null ? <MicrophoneIcon className="size-5" /> : <StopIcon weight="fill" />}
          </InputGroupButton>
          <InputGroupButton type="submit" size="icon-sm" variant={asleep || blank && !stoppable ? "secondary" : "default"} className="size-9" aria-label={blank && stoppable ? "Stop" : "Send"} disabled={blank && !stoppable}>
            {blank && stoppable ? <StopIcon weight="fill" /> : <ArrowUpIcon className="size-5" weight="bold" />}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}
