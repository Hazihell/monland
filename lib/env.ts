import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import { CALL_MARK, COMMAND_MARK, UNIT_MARK } from "./proc.ts";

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
const FILLED = z.string().min(1, "is empty: give it a value, or unset it").optional();

const VARIABLES = z.object({
  MONLAND_DIR         : FILLED,
  MONLAND_URL         : FILLED,
  MONLAND_TOKEN       : TEXT,
  MONLAND_SERVICE     : z.enum(["serve", "device"], "needs serve or device").optional(),
  MONLAND_SUPERVISOR  : z.string().regex(/^[1-9]\d*$/, "needs a process id").transform(Number).optional(),
  MONLAND_UPDATES     : FILLED,
  MONLAND_SRC         : FILLED,
  MONLAND_INSTALL     : FILLED,
  MONLAND_GATE        : FILLED,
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

// whose a command a device runs is, in its environment and that of all it
// starts: its mon, and the submon if one had it run
export const MON_MARK = "MONLAND_MON";
export const SUBMON_MARK = "MONLAND_SUBMON";

// a submon's own shell has only some of the last three, by system and program
export const MON_MARKS = [MON_MARK, SUBMON_MARK, COMMAND_MARK, UNIT_MARK, CALL_MARK];

export const DATA_NAMED = ENV.MONLAND_DIR ?? "~/.monland";

export const DATA_DIR = from_home(DATA_NAMED);

export const CONFIG_HOME = ENV.XDG_CONFIG_HOME || os.homedir() + "/.config";

// the fixed prompts' files, which the installer writes
export const SHARE = process.platform === "win32" ? (ENV.LOCALAPPDATA ?? os.homedir() + "\\AppData\\Local") + "\\monland" : (ENV.XDG_DATA_HOME || os.homedir() + "/.local/share") + "/monland";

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

export const REFUSING_DIR = "refused-commands";

export function stop_refusing(env: Record<string, string | undefined>): void {
  if (env.PATH !== undefined) {
    env.PATH = env.PATH.split(path.delimiter).filter((dir) => path.basename(path.dirname(dir)) !== REFUSING_DIR).join(path.delimiter);
  }
  if (env.BASH_ENV?.includes("/" + REFUSING_DIR + "/") === true) {
    delete env.BASH_ENV;
  }
}

export function environment(): Record<string, string | undefined> {
  return { ...process.env };
}

export function variables_set(names: string[]): Record<string, string> {
  return Object.fromEntries(names.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])));
}
