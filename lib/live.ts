import type { Live } from "../protocol/app.ts";
import type { Kind } from "../protocol/model.ts";
import { parse } from "./json.ts";

export function live_push(live: Live[], kind: Kind, text: string, fresh = false): void {
  const top = live[live.length - 1];
  if (top !== undefined && top.kind === kind && !fresh) {
    top.text += text;
  } else {
    live.push({ kind, text });
  }
}

export function live_land(live: Live[], kind: Kind, text: string): void {
  const has = live.map((l) => {
    const said = l.text.trim();
    return l.kind !== kind ? 0 : text.startsWith(said) ? said.length : kind === "tool" && call_same(said, text) ? text.length : 0;
  });
  const most = Math.max(...has);
  const at = most > 0 ? has.indexOf(most) : live.findLastIndex((l) => l.kind === kind);
  live.splice(0, at + 1);
}

// a call's input streams in spaced as its vendor writes it
function call_same(a: string, b: string): boolean {
  const [x, y] = [a, b].map((call) => [call.split(" ", 1)[0], parse(call.slice(call.indexOf(" ") + 1))]);
  return x[1] !== null && JSON.stringify(x) === JSON.stringify(y);
}

export function live_set(live: Live[], now: Live[]): void {
  const gone = live.findIndex((_, from) => live.slice(from).every((l, k) => now[k]?.kind === l.kind && now[k].text.startsWith(l.text)));
  const held = gone < 0 ? [] : live.slice(gone);
  const next = now.map((l, k) => (k < held.length ? Object.assign(held[k], l) : l));
  live.splice(0, live.length, ...next);
}
