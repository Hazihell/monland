import { send } from "./tabs.ts";

const KEYS: Record<string, { code: number; text?: string }> = {
  Enter: { code: 13, text: "\r" }, Backspace: { code: 8 }, Delete: { code: 46 }, Escape: { code: 27 }, ArrowUp: { code: 38 }, ArrowDown: { code: 40 }, ArrowLeft: { code: 37 }, ArrowRight: { code: 39 },
  Home: { code: 36 }, End: { code: 35 }, PageUp: { code: 33 }, PageDown: { code: 34 }, Tab: { code: 9 },
};
const MODIFIERS: Record<string, number> = { "Shift+": 8, "Control+": 2, "": 0 };
const KEY = /^(Shift\+|Control\+|)(\w{2,})$/;

function code_of(sign: string): string | undefined {
  return /[a-z]/i.test(sign) ? "Key" + sign.toUpperCase() : /\d/.test(sign) ? "Digit" + sign : sign === " " ? "Space" : undefined;
}

export function known(key: string): boolean {
  return Object.hasOwn(KEYS, KEY.exec(key)?.[2] ?? "");
}

// key: one that is known, or one sign
export async function press(session: string, key: string, held_ms = 0): Promise<void> {
  const [, modifier = "", name = key] = known(key) ? KEY.exec(key) ?? [] : [];
  const { code, text } = known(key) ? KEYS[name] : {
    // any other sign's number is that of another key: & is ArrowUp's
    code: /[a-z0-9 ]/i.test(key) ? key.toUpperCase().charCodeAt(0) : 0, text: key };
  const event = { key: name, code: known(key) ? name : code_of(key), windowsVirtualKeyCode: code, modifiers: MODIFIERS[modifier] };
  void send(session, "Input.dispatchKeyEvent", { type: text === undefined ? "rawKeyDown" : "keyDown", ...event, text }).catch(() => {});
  held_ms > 0 && await Bun.sleep(held_ms);
  await send(session, "Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

export async function select_all(session: string): Promise<void> {
  const event = { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: MODIFIERS["Control+"] };
  await send(session, "Input.dispatchKeyEvent", { type: "rawKeyDown", ...event, commands: ["selectAll"] });
  await send(session, "Input.dispatchKeyEvent", { type: "keyUp", ...event });
}
