import "./renamed.ts";
import { create } from "zustand";
import type { Piece } from "../../protocol/addon.ts";
import { chip_char, CHIPS_MOST, chips_cut, chips_md, chip_md, type Chip } from "../../lib/chip.ts";
import { get, parse, rec, str } from "../../lib/json.ts";
import { ext_kind, media_ext } from "../../lib/media.ts";
import { base_of } from "../../lib/places.ts";
import { ref_label } from "../../lib/ref.ts";
import { act, holds, note, OUT, storage_put } from "./monland.ts";
import { uuid } from "./view.ts";

type Up = { $: "going"; part: number } | { $: "failed" };

// file: the upload of this page it stands for; up: until that is done
export type Held = Chip & { file?: string; up?: Up };

// chips: those taken out of the text too, as undo may bring them back
export type Draft = { text: string; chips: Partial<Record<number, Held>> };

const TEXT  = "monland.draft.";
const CHIPS = "monland.chips.";
const REFS  = "monland.refs.";
const LINE  = "monland.line.";
const SEEN = 20;
const EMPTY: Draft = { text: "", chips: {} };

export const useDrafts = create<Partial<Record<string, Draft>>>(() => ({}));

export function draft_of(mon: string): Draft {
  return useDrafts.getState()[mon] ?? EMPTY;
}

// what a box on screen does with a change that isn't typed: null while it is
// not in use, and the draft is changed instead
type Field = { caret: number; insert: (text: string, from: number, to: number) => void } | null;

const FIELDS = new Map<string, () => Field>();
const CARETS = new Map<string, number>();
const GOES_ONCE_UP = new Set<string>();

export function field_open(mon: string, field: () => Field): () => void {
  FIELDS.set(mon, field);
  keep_in_tab(copy_of(mon));
  return () => {
    FIELDS.delete(mon);
    let_go(mon);
  };
}

// where the text goes on: its end, if it was never in use
export function caret_kept(mon: string): number {
  const most = draft_of(mon).text.length;
  return Math.min(CARETS.get(mon) ?? most, most);
}

// the browser tells of a move only a while after it, so a box in use is asked
export function caret_at(mon: string): number {
  return FIELDS.get(mon)?.()?.caret ?? caret_kept(mon);
}

export function caret_put(mon: string, at: number): void {
  CARETS.set(mon, at);
}

// typed there, taken out again or not; a chip nobody knows is dropped
export function draft_typed(mon: string, text: string): void {
  const { chips } = draft_of(mon);
  put(mon, known(text, chips));
  nothing_waits(mon);
}

// a Send that waited for files since taken out is for the user to press again
function nothing_waits(mon: string): void {
  if (in_text(draft_of(mon)).every(({ up }) => up === undefined)) {
    GOES_ONCE_UP.delete(mon);
  }
}

function known(text: string, chips: Draft["chips"]): Draft {
  return { text: chips_cut(text).filter(({ id }) => id === null || id in chips).map((cut) => cut.text).join(""), chips };
}

function put(mon: string, draft: Draft): void {
  useDrafts.setState({ [mon]: draft });
  flow();
  keep(mon);
}

function in_text({ text, chips }: Draft): Held[] {
  return chips_cut(text).flatMap(({ id }) => (id === null ? [] : chips[id] ?? []));
}

let full = false;

function keep(mon: string): void {
  if (signed_out_since()) {
    location.reload();
    return;
  }
  const copy = copy_of(mon);
  keep_in_tab(copy);
  const over = localStorage.getItem(TEXT + mon);
  const seen = LINES.get(mon);
  storage_put(LINE + mon, over === null || over === seen?.text ? seen?.line ?? uuid() : uuid());
  const kept = copy.every(([key, what]) => (what === null ? (localStorage.removeItem(key), true) : storage_put(key, what)));
  if (!kept && !full) {
    note("This browser has no room left to keep your draft: send it before you leave.");
  }
  full = !kept;
  line_up(mon);
  FIELDS.has(mon) || let_go(mon);
}

type Copy = Array<[key: string, what: string | null]>;

function copy_of(mon: string): Copy {
  const { text, chips } = draft_of(mon);
  const ids = chips_cut(text).flatMap(({ id }) => id ?? []);
  return [
    [CHIPS + mon, ids.length === 0 ? null : JSON.stringify(Object.fromEntries(ids.map((id) => [id, kept_as(chips[id])])))],
    [TEXT + mon, text === "" ? null : text],
  ];
}

// a chat on screen has its text in the tab too: that is what its reload opens,
// as another tab with the same chat writes over the browser's
function keep_in_tab(copy: Copy): void {
  copy.forEach(([key]) => sessionStorage.removeItem(key));
  try {
    copy.forEach(([key, what]) => what !== null && sessionStorage.setItem(key, what));
  } catch {
    copy.forEach(([key]) => sessionStorage.removeItem(key));
  }
}

// a chat left takes up what other windows make of its text
function let_go(mon: string): void {
  if ([CHIPS, TEXT].every((of) => localStorage.getItem(of + mon) === sessionStorage.getItem(of + mon))) {
    keep_in_tab([[CHIPS + mon, null], [TEXT + mon, null]]);
  }
}

// a file this page has on its way stays with its chip
function read(mon: string, from: Storage): void {
  const all = parse(from.getItem(CHIPS + mon));
  const here = draft_of(mon).chips;
  const chips = Object.entries(rec(all) ? all as Draft["chips"] : {}).map(([id, chip]) => {
    const mine = here[Number(id)];
    return [id, chip?.up !== undefined && mine?.file !== undefined && mine.label === chip.label ? mine : chip];
  });
  useDrafts.setState({ [mon]: known(from.getItem(TEXT + mon) ?? "", Object.fromEntries(chips) as Draft["chips"]) });
  if (from.getItem(TEXT + mon) === localStorage.getItem(TEXT + mon)) {
    line_up(mon);
  } else {
    LINES.delete(mon);
  }
}

// line: the same for as long as each window writes over a text it has seen;
// text: the browser's copy, as this window saw it last
const LINES = new Map<string, { line: string | null; text: string | null }>();

function line_up(mon: string): void {
  LINES.set(mon, { line: localStorage.getItem(LINE + mon), text: localStorage.getItem(TEXT + mon) });
}

function kept_as(chip: Held | undefined): Held | undefined {
  return chip === undefined ? undefined : { $: chip.$, label: chip.label, to: chip.to, ...(chip.up === undefined ? {} : { up: { $: "failed" as const } }) };
}

const PEN = document.createElement("canvas").getContext("2d");
// in px of a text of 17: a quarter of an em, and a chip's icon and room beside its name (Chip.tsx)
const QUARTER = 4.25;
const BESIDE_NAME = 39;
const PICTURE = 10;
const WIDEST = 56;

function quarters({ $, label }: Chip): number {
  if ($ === "picture" || PEN === null) {
    return PICTURE;
  }
  PEN.font = '500 14.5px "Hanken Grotesk", system-ui, sans-serif';
  return Math.min(WIDEST, Math.ceil((PEN.measureText(label).width + BESIDE_NAME) / QUARTER));
}

let last = -1;

// past the most chips a draft has, their links
function chars_of(mon: string, parts: Array<string | Held>): string {
  const { text, chips } = draft_of(mon);
  const free = Array.from({ length: CHIPS_MOST }, (_, k) => (last + 1 + k) % CHIPS_MOST).filter((id) => !(id in chips));
  const added: Draft["chips"] = {};
  const chars = parts.map((part) => {
    const id = typeof part === "string" ? undefined : free.shift();
    if (typeof part === "string" || id === undefined) {
      return typeof part === "string" ? part : chip_md(part);
    }
    added[id] = part;
    last = id;
    return chip_char(id, quarters(part));
  });
  useDrafts.setState({ [mon]: { text, chips: { ...chips, ...added } } });
  return chars.join("");
}

// over: what of the text they take the place of; the caret, if nothing
export function draft_put(mon: string, parts: Array<string | Held>, over?: [number, number]): void {
  const field = FIELDS.get(mon)?.() ?? null;
  const [from, to] = over ?? [caret_at(mon), caret_at(mon)];
  const text = chars_of(mon, parts);
  if (field === null) {
    const was = draft_of(mon).text;
    draft_typed(mon, was.slice(0, from) + text + was.slice(to));
  } else {
    field.insert(text, from, to);
  }
  caret_put(mon, from + text.length);
}

function draft_add(mon: string, chips: Held[]): void {
  const { text } = draft_of(mon);
  const at = caret_at(mon);
  const before = /[^\s([]$/u.test(text.slice(0, at)) ? " " : "";
  const after = /^[\s.,;:!?)\]]/u.test(text.slice(at)) ? "" : " ";
  draft_put(mon, [before, ...chips.flatMap((chip, k) => (k === 0 ? [chip] : [" ", chip])), after]);
}

export type Said = { to: string; text: string; name?: string };

export function item_add(mon: string, { to, text, name }: Said, words = ""): void {
  draft_add(mon, [item(to, ref_label(text), name === undefined ? "" : ref_label(name))]);
  const typed = draft_of(mon).text;
  const lines = chips_md(typed, {}).split("\n").map((line) => line.trim()).join("\n");
  if (words !== "" && !("\n" + lines + "\n").includes("\n" + words.trim() + "\n")) {
    draft_put(mon, [lines.trim() === "" ? words : (typed.endsWith("\n") ? "" : "\n") + words], [typed.length, typed.length]);
  }
}

function item(to: string, label: string, name: string): Chip {
  return { $: "link", label: [name, label].filter((part) => part !== "").join(": ") || to, to };
}

type Upload = { file: File; peek: string; mon: string; xhr?: XMLHttpRequest };

const UPLOADS = new Map<string, Upload>();

// over: the chip whose file is chosen again
export function draft_attach(mon: string, files: File[], over: number | null = null): void {
  const chips = files.map((file): Held => {
    const ext = media_ext(file.name);
    const picture = ext === "" ? file.type.startsWith("image/") : ext_kind(ext) === "image";
    const key = uuid();
    UPLOADS.set(key, { file, mon, peek: picture ? URL.createObjectURL(file) : "" });
    return { $: picture ? "picture" : "file", label: file.name.replace(/[[\]\\\n]/g, "").trim() || "file", to: "", file: key, up: { $: "going", part: 0 } };
  });
  const { text } = draft_of(mon);
  const old = over === null ? undefined : chips_cut(text).find(({ id }) => id === over);
  if (chips.length === 0) {
    return;
  }
  if (old === undefined) {
    draft_add(mon, chips);
  } else {
    draft_put(mon, chips, [old.at, old.at + old.text.length]);
  }
  if (in_text(draft_of(mon)).filter(({ $ }) => $ === "picture").length > SEEN) {
    note("The mon sees the first " + SEEN + " pictures of a message.");
  }
}

export function peek_of({ file, to }: Held): string {
  return UPLOADS.get(file ?? "")?.peek || to;
}

// a chip copied while its file went up: as far as that is now
export function upload_of(chip: Chip & { file: string }): Held {
  const same = Object.values(useDrafts.getState()).flatMap((draft) => Object.values(draft?.chips ?? {})).find((held) => held?.file === chip.file);
  return same === undefined ? { ...chip, up: { $: "failed" } } : { ...same, label: chip.label };
}

// false: its file is no longer here, and has to be chosen again
export function upload_again({ file }: Held): boolean {
  if (file === undefined || !UPLOADS.has(file)) {
    return false;
  }
  mark(file, { up: { $: "going", part: 0 } });
  return true;
}

// how far a file is isn't kept, so nothing is written over another window's text for it
function mark(file: string, to: Partial<Held>): void {
  for (const [mon, draft] of Object.entries(useDrafts.getState())) {
    if (draft !== undefined && Object.values(draft.chips).some((chip) => chip?.file === file)) {
      useDrafts.setState({ [mon]: { ...draft, chips: Object.fromEntries(Object.entries(draft.chips).map(([id, chip]) => [id, chip?.file === file ? { ...chip, ...to } : chip])) } });
      flow();
      to.up?.$ === "going" || keep(mon);
    }
  }
}

// a file goes up for as long as a draft's text has it
function flow(): void {
  const all = UPLOADS.size === 0 ? [] : Object.values(useDrafts.getState()).flatMap((draft) => (draft === undefined ? [] : in_text(draft)));
  const going = new Set(all.flatMap(({ file, up }) => (up?.$ === "going" ? file ?? [] : [])));
  for (const [key, upload] of UPLOADS) {
    if (going.has(key) && upload.xhr === undefined) {
      up_start(key, upload);
    } else if (!going.has(key) && upload.xhr !== undefined) {
      const { xhr } = upload;
      upload.xhr = undefined;
      xhr.abort();
    }
  }
  holds("upload", all.some(({ file, up }) => up !== undefined && UPLOADS.has(file ?? "")));
}

function up_start(key: string, upload: Upload): void {
  const { file, mon } = upload;
  const xhr = new XMLHttpRequest();
  upload.xhr = xhr;
  xhr.open("POST", "/api/media?mon=" + encodeURIComponent(mon) + "&name=" + encodeURIComponent(file.name));
  xhr.upload.onprogress = (ev) => upload.xhr === xhr && mark(key, { up: { $: "going", part: ev.lengthComputable ? ev.loaded / ev.total : 0 } });
  xhr.onloadend = () => {
    if (upload.xhr !== xhr) {
      return;
    }
    const answer = parse(xhr.responseText);
    const to = str(get(answer, "url"));
    if (to === undefined) {
      note("Could not upload: " + (str(get(answer, "error")) ?? (xhr.status === 0 ? "Can't reach Monland." : "HTTP " + xhr.status)));
    }
    upload.xhr = undefined;
    mark(key, to === undefined ? { up: { $: "failed" } } : { to, up: undefined });
    GOES_ONCE_UP.forEach((of) => waited(of));
  };
  xhr.send(file);
}

function waited(mon: string): void {
  const ups = in_text(draft_of(mon)).flatMap(({ up }) => up ?? []);
  if (ups.some(({ $ }) => $ === "failed")) {
    GOES_ONCE_UP.delete(mon);
  } else if (ups.length === 0) {
    draft_send(mon);
  }
}

export function draft_send(mon: string): void {
  const draft = draft_of(mon);
  const ups = in_text(draft).flatMap(({ up }) => up ?? []);
  GOES_ONCE_UP.delete(mon);
  if (ups.some(({ $ }) => $ === "failed")) {
    note("A file didn't upload: retry it or remove it.");
  } else if (ups.length > 0) {
    GOES_ONCE_UP.add(mon);
    note("Sends once uploaded.");
  } else if (act({ $: "Send", text: chips_md(draft.text, draft.chips) }, { mon, failed: () => draft_of(mon).text.trim() === "" && put(mon, draft) })) {
    put(mon, EMPTY);
    CARETS.delete(mon);
    files_drop();
  }
}

function files_drop(): void {
  const held = new Set(Object.values(useDrafts.getState()).flatMap((draft) => Object.values(draft?.chips ?? {}).map((chip) => chip?.file)));
  UPLOADS.forEach(({ peek }, key) => {
    if (!held.has(key)) {
      peek !== "" && URL.revokeObjectURL(peek);
      UPLOADS.delete(key);
    }
  });
}

const SIGNED_OUT = localStorage.getItem(OUT);

function signed_out_since(): boolean {
  return (localStorage.getItem(OUT) ?? SIGNED_OUT) !== SIGNED_OUT;
}

// every draft of this browser, those its other tabs hold too: only for a
// sign-out the user asked for, never for a session that ended by itself
export function drafts_delete(): void {
  CARETS.clear();
  GOES_ONCE_UP.clear();
  useDrafts.setState({}, true);
  flow();
  files_drop();
  clear(localStorage);
  clear(sessionStorage);
  // short, so it fits where a draft was in a full browser
  storage_put(OUT, Date.now().toString(36));
}

window.addEventListener("storage", ({ key }) => {
  if (key === OUT && signed_out_since()) {
    location.reload();
  }
  const mon = [TEXT, CHIPS].flatMap((of) => (key?.startsWith(of) === true ? key.slice(of.length) : [])).at(0);
  if (mon === undefined || FIELDS.has(mon) || sessionStorage.getItem(TEXT + mon) !== null) {
    return;
  }
  if (draft_of(mon).text === "" || localStorage.getItem(LINE + mon) === LINES.get(mon)?.line) {
    read(mon, localStorage);
    nothing_waits(mon);
    flow();
  } else {
    keep_in_tab(copy_of(mon));
  }
});

function kept_in(storage: Storage, of: string): string[] {
  return Object.keys(storage).filter((k) => k.startsWith(of)).map((k) => k.slice(of.length));
}

function clear(storage: Storage): void {
  [TEXT, CHIPS, REFS, LINE].forEach((of) => kept_in(storage, of).forEach((mon) => storage.removeItem(of + mon)));
}

const TAB = sessionStorage.getItem(OUT);
// a tab that slept through a sign-out still has its own copies
if (SIGNED_OUT !== null && TAB !== SIGNED_OUT) {
  clear(sessionStorage);
}
sessionStorage.setItem(OUT, SIGNED_OUT ?? "");

for (const mon of new Set([localStorage, sessionStorage].flatMap((storage) => kept_in(storage, TEXT)))) {
  read(mon, sessionStorage.getItem(TEXT + mon) === null ? localStorage : sessionStorage);
  // a version before kept it in the tab alone
  if (TAB === null && localStorage.getItem(TEXT + mon) === null) {
    keep(mon);
  }
}

// what a version kept whose list was the app's own: only the item's number
type Old = { id: number; label: string };
type Ref = { to: string; label: string; name?: string };

// needs: the addon whose page stands in that list's place
export function refs_moved(mon: string, needs?: Piece): void {
  const refs = parse(sessionStorage.getItem(REFS + mon));
  const all = Array.isArray(refs) ? refs as Array<Ref | Old> : [];
  if (needs === undefined && all.some((r) => !("to" in r))) {
    return;
  }
  sessionStorage.removeItem(REFS + mon);
  const chips = all.map((r) => ("to" in r ? item(r.to, r.label, r.name ?? "") : item(base_of(needs as Piece, mon) + "#" + r.id, r.label, needs?.name + " " + r.id)));
  if (chips.length > 0) {
    CARETS.delete(mon);
    draft_add(mon, chips);
  }
}

kept_in(sessionStorage, REFS).forEach((mon) => refs_moved(mon));
