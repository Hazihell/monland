import { z } from "zod";
import { read_json, write_whole } from "../write/write.ts";
import { DATA_DIR, variable } from "../../lib/env.ts";
import { err_why } from "../../lib/err.ts";
import type { Locale as Told } from "../../protocol/extension.ts";

const FILE = DATA_DIR + "/locale.json";
const TOLD: z.ZodType<Told> = z.object({ languages: z.array(z.string()), zone: z.string() });

const LANGUAGES = 10;

let changed = (): void => {};

function languages_in(text: string): string[] | null {
  try {
    return Intl.getCanonicalLocales(text.split(",").slice(0, LANGUAGES));
  } catch {
    return null;
  }
}

function zone_in(text: string): string | null {
  try {
    // an offset such as +03:00 means the opposite where TZ is read
    return /^[a-z]/i.test(text) ? new Intl.DateTimeFormat("en", { timeZone: text }).resolvedOptions().timeZone : null;
  } catch {
    return null;
  }
}

function kept(): Told | null {
  try {
    return read_json(FILE, TOLD);
  } catch (err) {
    console.error("monland: " + err_why(err));
    return null;
  }
}

function of_system(): Told {
  const set = variable("LC_ALL") || variable("LC_MESSAGES") || variable("LANG") || "";
  const tag = set.replace(/[.@].*$/, "").replace("_", "-");
  return { languages: /^(C|POSIX|)$/.test(tag) ? [] : languages_in(tag) ?? [], zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}

// The owner's languages, the best first, and time zone, as the device they last
// opened the app on has them; before that, this computer's.
export namespace Locale {

  export function now(): Told {
    return kept() ?? of_system();
  }

  export function told(languages: string | null, zone: string | null): void {
    const told = { languages: languages_in(languages ?? ""), zone: zone_in(zone ?? "") };
    if (told.languages === null || told.zone === null) {
      return;
    }
    const text = JSON.stringify(told);
    if (text !== JSON.stringify(kept())) {
      try {
        write_whole(FILE, text);
        changed();
      } catch (err) {
        console.error("monland: the owner's language and time zone couldn't be kept: " + err_why(err));
      }
    }
  }

  export function on_change(then: () => void): void {
    changed = then;
  }
}
