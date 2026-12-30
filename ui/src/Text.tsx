import { cn } from "cn";
import { useEffect, useRef, useState, type ClipboardEvent, type ComponentProps, type ReactNode, type RefObject } from "react";
import { chip_md, chips_cut, chips_md, chips_read } from "../../lib/chip.ts";
import { get, list, parse, str } from "../../lib/json.ts";
import { BoxChip } from "./Chip.tsx";
import { caret_kept, caret_put, draft_attach, draft_of, draft_put, draft_typed, field_open, peek_of, upload_again, upload_of, useDrafts, type Draft, type Held } from "./draft.ts";
import { InputGroupTextarea } from "./kit/kit.ts";
import { viewer_open } from "./Viewer.tsx";

// both layers wrap alike only while all of this is the same for both
const LAYER = "col-start-1 row-start-1 w-full min-w-0 px-4 pt-2.5 pb-0 text-base/7 font-normal tracking-normal whitespace-pre-wrap wrap-break-word";
const [LINE, ABOVE] = [28, 10];
// so a line break at the end of the layer makes its line, as it does in the field
const END = "\u200b";
// a chip's character, in the units a selection counts in
const CHAR = 2;

const COPIED = "application/x-monland-chips";

type Copied = string | { md: string } | { $: "picture" | "file"; label: string; file: string };

function copied(text: string, chips: Draft["chips"]): Copied[] {
  return chips_cut(text).flatMap(({ id, text: typed }): Copied[] => {
    const chip = id === null ? undefined : chips[id];
    if (id === null || chip === undefined) {
      return id === null ? [typed] : [];
    }
    return [chip.up !== undefined && (chip.$ === "picture" || chip.$ === "file") ? { $: chip.$, label: chip.label, file: chip.file ?? "" } : { md: chip_md(chip) }];
  });
}

// any page may put this type on the clipboard: a link in it is read as one in plain text is
function pasted(json: string): Array<string | Held> {
  return list(parse(json)).flatMap((x): Array<string | Held> => {
    const [md, label, file] = [str(get(x, "md")), str(get(x, "label")), str(get(x, "file"))];
    if (label !== undefined && file !== undefined) {
      return [upload_of({ $: get(x, "$") === "picture" ? "picture" : "file", label, to: "", file })];
    }
    return typeof x === "string" ? [x] : chips_read(md ?? "");
  });
}

// eslint-disable-next-line @typescript-eslint/no-deprecated -- nothing newer edits a field as typing does, for its undo to have
const edit = (command: "insertText" | "delete", text?: string) => document.execCommand(command, false, text);

function insert(el: HTMLTextAreaElement, text: string, from: number, to: number, composing: boolean): void {
  // Chrome keeps a word being composed open through an insert, and the next letters would replace those before it
  if (composing) {
    el.blur();
    el.focus();
  }
  el.setSelectionRange(from, to);
  if (!edit("insertText", text)) {
    el.setRangeText(text, from, to, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  // it follows the caret as the user types, not as the page inserts
  const room = el.parentElement;
  if (room !== null && room.scrollHeight > room.clientHeight) {
    const twin = document.createElement("div");
    twin.className = cn(LAYER, "invisible absolute inset-x-0 top-0");
    twin.textContent = el.value.slice(0, el.selectionEnd) + END;
    room.append(twin);
    const bottom = twin.offsetHeight;
    twin.remove();
    room.scrollTop = Math.max(Math.min(room.scrollTop, bottom - LINE - ABOVE), bottom - room.clientHeight);
  }
}

type Props = Omit<ComponentProps<"textarea">, "value" | "onChange" | "ref"> & { mon: string; area: RefObject<HTMLTextAreaElement | null>; typed: () => void; choose: (over: number) => void };

// the browser's own text field, each chip drawn over its blank character
export function Text({ mon, area, typed, choose, hidden, ...props }: Props): ReactNode {
  const { text, chips } = useDrafts((s) => s[mon]) ?? draft_of(mon);
  const composing = useRef(false);
  const [[from, to], setPicked] = useState([0, 0]);

  useEffect(() => field_open(mon, () => {
    const el = area.current;
    return el === null || document.activeElement !== el ? null : { caret: el.selectionEnd, insert: (what, from, to) => insert(el, what, from, to, composing.current) };
  }), [mon, area]);

  useEffect(() => {
    let pressed = false;
    const moved = (ev: Event) => {
      const el = area.current;
      if (ev.type === "pointerdown") {
        pressed = ev.target === el;
        return;
      }
      const on = el !== null && document.activeElement === el;
      // a press puts the caret itself, a long one and Firefox's before the focus comes
      if (on && ev.type === "focusin" && !pressed && el.selectionEnd !== caret_kept(mon)) {
        el.setSelectionRange(caret_kept(mon), caret_kept(mon));
      }
      if (el !== null && (on || (ev.type === "focusout" && ev.target === el))) {
        caret_put(mon, el.selectionEnd);
      }
      pressed &&= ev.type === "selectionchange";
      const [from, to] = on && el.selectionStart !== el.selectionEnd ? [el.selectionStart, el.selectionEnd] : [0, 0];
      setPicked((was) => (was[0] === from && was[1] === to ? was : [from, to]));
    };
    const kinds = ["pointerdown", "selectionchange", "focusin", "focusout"];
    kinds.forEach((kind) => document.addEventListener(kind, moved));
    return () => kinds.forEach((kind) => document.removeEventListener(kind, moved));
  }, [mon, area]);

  const copy = (ev: ClipboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart, selectionEnd } = ev.currentTarget;
    const some = text.slice(selectionStart, selectionEnd);
    if (chips_cut(some).every(({ id }) => id === null)) {
      return;
    }
    ev.preventDefault();
    ev.clipboardData.setData("text/plain", chips_md(some, chips));
    ev.clipboardData.setData(COPIED, JSON.stringify(copied(some, chips)));
    ev.type === "cut" && edit("delete");
  };

  const paste = (ev: ClipboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart, selectionEnd } = ev.currentTarget;
    const files = [...ev.clipboardData.files];
    const own = pasted(ev.clipboardData.getData(COPIED));
    const plain = ev.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
    const parts = own.length > 0 ? own : chips_read(chips_md(plain, {}));
    if (files.length === 0 && parts.length < 2 && parts[0] === plain) {
      return;
    }
    ev.preventDefault();
    parts.length > 0 && draft_put(mon, parts, [selectionStart, selectionEnd]);
    draft_attach(mon, files);
  };

  const press = (chip: Held, id: number, at: number, img: HTMLImageElement | null) => {
    if (chip.up?.$ === "failed") {
      upload_again(chip) || choose(id);
    } else if (img !== null) {
      viewer_open(img);
    } else {
      area.current?.focus();
      area.current?.setSelectionRange(at, at + CHAR);
    }
  };

  const cuts = chips_cut(text);
  const drawn = cuts.flatMap(({ id }) => (id === null ? [] : chips[id] ?? []));
  return (
    <div className="grid max-h-[40vh] overflow-y-auto overscroll-contain" hidden={hidden}>
      <InputGroupTextarea ref={area} className={cn(LAYER, "h-full min-h-0 overflow-hidden")} rows={1} aria-description={drawn.length === 0 ? undefined : "With " + drawn.map((chip) => chip.label).join(", ")} value={text} onChange={(ev) => { typed(); draft_typed(mon, ev.target.value); }} onCopy={copy} onCut={copy} onPaste={paste} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} {...props} />
      {drawn.length === 0 ? null : (
        <div className={cn(LAYER, "pointer-events-none z-1 text-transparent select-none")}>
          {cuts.map(({ at, text: typed, id }) => {
            const chip = id === null ? undefined : chips[id];
            return id === null || chip === undefined ? <span key={"text" + at} aria-hidden>{typed}</span> : (
              <span key={id} className="relative">{typed}<BoxChip chip={chip} src={peek_of(chip)} on={at >= from && at < to} press={(img) => press(chip, id, at, img)} /></span>
            );
          })}
          {END}
        </div>
      )}
    </div>
  );
}
