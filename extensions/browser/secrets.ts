import { read_sealed, write_sealed } from "./sealed.ts";

type Print = { size: number; sum: number; mac: string; kept: boolean; until?: number };

export const LEAST = 4;
const KEPT_MOST = 200;
const CODE_MS = 30 * 60e3;
export const URL_MOST = 300;
const HIDDEN = "[hidden]";
export const BY_USER = "[filled by the user]";

const HTML: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

const PRINTS = new Map<string, Print>();
let key: Buffer = crypto.getRandomValues(Buffer.alloc(32));
let file: string | null = null;
let unlocked = false;

const NOT_SEEN = /[\s\u00AD\u200B-\u200D\u2060\uFEFF]/;

// a page draws a text in capitals, in boxes apart or with fewer spaces
export function bare(text: string): { letters: string; at: number[] } {
  const at: number[] = [];
  let letters = "";
  for (let k = 0; k < text.length; k++) {
    if (!NOT_SEEN.test(text[k])) {
      const small = text[k].toLowerCase();
      letters += small.length === 1 ? small : text[k];
      at.push(k);
    }
  }
  return { letters, at };
}

function mac_of(letters: string): string {
  return new Bun.CryptoHasher("sha256", key).update(letters).digest("hex");
}

function sums(letters: string, size: number): Uint32Array {
  const by = key.readUInt32LE() | 1;
  const all = new Uint32Array(Math.max(0, letters.length - size + 1));
  let [sum, first] = [0, 1];
  for (let k = 0; k < letters.length; k++) {
    sum = Math.imul(sum, by) + letters.charCodeAt(k) - (k < size ? 0 : Math.imul(letters.charCodeAt(k - size), first)) | 0;
    first = k < size ? Math.imul(first, by) : first;
    if (k >= size - 1) {
      all[k - size + 1] = sum;
    }
  }
  return all;
}

export function unlock(raw: Buffer, at: string | null): void {
  if (unlocked) {
    return;
  }
  [key, file, unlocked] = [raw, at, true];
  const kept = file === null ? null : read_sealed(file, key) as Print[] | null;
  kept?.forEach((print) => PRINTS.set(print.mac, print));
}

function prints(secret: string): Array<Pick<Print, "size" | "sum" | "mac">> {
  if (secret.length < LEAST) {
    return [];
  }
  return [
    secret,
    encodeURIComponent(secret.toWellFormed()),
    encodeURI(secret.toWellFormed()),
    new URLSearchParams([["", secret]]).toString().slice(1),
    JSON.stringify(secret).slice(1, -1),
    secret.replace(/[&<>"']/g, (c) => HTML[c]),
    Buffer.from(secret).toString("base64").replace(/=+$/, ""),
  ].map((form) => bare(form).letters).filter((letters) => letters.length >= LEAST).map((letters) => ({ size: letters.length, sum: sums(letters, letters.length)[0], mac: mac_of(letters) }));
}

export function hide(secret: string, kept = false): void {
  let more = false;
  for (const print of prints(secret)) {
    const was = PRINTS.get(print.mac);
    if (was === undefined || was.until !== undefined || (kept && !was.kept)) {
      PRINTS.set(print.mac, { ...print, kept });
      more = true;
    }
  }
  if (kept && file !== null && more) {
    write_sealed(file, key, [...PRINTS.values()].filter((print) => print.kept).slice(-KEPT_MOST));
  }
}

export function hide_code(code: string): void {
  const digits = code.replace(/\D/g, "");
  const grouped = [2, 3, 4].map((size) => digits.match(new RegExp(".{1," + size + "}", "g"))?.join("-") ?? "");
  for (const print of [code, digits, ...grouped].flatMap(prints)) {
    const was = PRINTS.get(print.mac);
    if (was === undefined || was.until !== undefined) {
      PRINTS.set(print.mac, { ...print, kept: false, until: Date.now() + CODE_MS });
    }
  }
}

const TYPED = new Set<string>();

export function keep_typed(...where_and_what: string[]): void {
  TYPED.add(mac_of(where_and_what.join("\n")));
}

export function was_typed(...where_and_what: string[]): boolean {
  return TYPED.size > 0 && TYPED.has(mac_of(where_and_what.join("\n")));
}

export function masked(text: string, also: string[] = []): string {
  return masked_all([text], also)[0];
}

export function masked_all(texts: string[], also: string[]): string[] {
  const all = new Map([...also.flatMap(prints).map((print) => [print.mac, print] as const), ...[...PRINTS].filter(([, { until }]) => until === undefined || until > Date.now())]);
  if (all.size === 0) {
    return texts;
  }
  const text = texts.join("");
  const { letters, at } = bare(text);
  const spans = [...Map.groupBy(all.values(), (print) => print.size)].flatMap(([size, alike]) => {
    const known = new Set(alike.map((print) => print.sum));
    const found: Array<{ from: number; to: number }> = [];
    sums(letters, size).forEach((sum, k) => {
      if (known.has(sum) && all.has(mac_of(letters.slice(k, k + size)))) {
        found.push({ from: at[k], to: at[k + size - 1] + 1 });
      }
    });
    return found;
  }).sort((a, b) => a.from - b.from);
  let [start, done, next] = [0, 0, 0];
  return texts.map((one) => {
    const end = start + one.length;
    let out = "";
    for (; next < spans.length && spans[next].from < end; next++) {
      const { from, to } = spans[next];
      out += from < done ? "" : text.slice(Math.max(done, start), from) + HIDDEN;
      done = Math.max(done, to);
    }
    out += text.slice(Math.max(done, start), end);
    start = end;
    return out;
  });
}

export function brief(text: string, most: number, also: string[] = []): string {
  return masked(text, also).slice(0, most);
}
