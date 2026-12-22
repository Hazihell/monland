import * as os from "node:os";
import { z } from "zod";

// key: the setting's name in config.json, or its variable's; the message
// never holds the value of one that may be a secret
export class BadSetting extends Error {
  readonly key: string;

  constructor(key: string, why: string) {
    super(why);
    this.key = key;
  }
}

const TEXT = z.string().optional();
const PLACE = z.string().min(1, "is empty: give it a path, or unset it").optional();

const VARIABLES = z.object({
  MONHIVE_DIR         : PLACE,
  MONHIVE_URL         : z.string().regex(/^https?:\/\/./, "needs a server's address: http://… or https://…").optional(),
  MONHIVE_TOKEN       : TEXT,
  MONHIVE_SERVICE     : z.enum(["serve", "device"], "needs serve or device").optional(),
  MONHIVE_SUPERVISOR  : z.string().regex(/^[1-9]\d*$/, "needs a process id").transform(Number).optional(),
  MONHIVE_UPDATES     : PLACE,
  MONHIVE_SRC         : PLACE,
  MONHIVE_INSTALL     : PLACE,
  MONHIVE_GATE        : PLACE,
  HOME                : TEXT,
  SHELL               : TEXT,
  SUDO_USER           : TEXT,
  USERNAME            : TEXT,
  USERDOMAIN          : TEXT,
  LOCALAPPDATA        : TEXT,
  XDG_CONFIG_HOME     : TEXT,
  XDG_DATA_HOME       : TEXT,
  CODEX_CA_CERTIFICATE: TEXT,
  NODE_EXTRA_CA_CERTS : TEXT,
});

export const ENV = variables();

function variables(): z.infer<typeof VARIABLES> {
  const got = VARIABLES.safeParse(process.env);
  if (!got.success) {
    const { path: [name], message } = got.error.issues[0];
    throw new BadSetting(String(name), String(name) + " " + message);
  }
  return got.data;
}

// the data folder as it was named, its ~ kept
export const DATA_NAMED = (ENV.MONHIVE_DIR ?? "~/.monhive").replace(/[\\/]+$/, "");

export const DATA_DIR = from_home(DATA_NAMED);

export const CONFIG_HOME = ENV.XDG_CONFIG_HOME || os.homedir() + "/.config";

// the fixed prompts' files, which the installer writes
export const SHARE = process.platform === "win32" ? (ENV.LOCALAPPDATA ?? os.homedir() + "\\AppData\\Local") + "\\monhive" : (ENV.XDG_DATA_HOME || os.homedir() + "/.local/share") + "/monhive";

// a leading ~ is the home folder, as in a shell; ~user is left alone
export function from_home(p: string): string {
  return p.replace(/^~(?=[\\/]|$)/, os.homedir());
}

export function variable(name: string): string | undefined {
  return process.env[name];
}

// read, and kept from what this process starts
export function take(name: string): string | undefined {
  const value = process.env[name];
  delete process.env[name];
  return value;
}

export function environment(): Record<string, string | undefined> {
  return { ...process.env };
}

export function variables_set(names: string[]): Record<string, string> {
  return Object.fromEntries(names.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])));
}
