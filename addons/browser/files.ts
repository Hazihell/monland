import * as fs from "node:fs";
import * as path from "node:path";
import { masked } from "./secrets.ts";
import type { Owner } from "./tabs.ts";

export const NOBACKUP = "nobackup";
export const DOWNLOADED = path.resolve(NOBACKUP, "downloads");
const DOWNLOAD_MOST = 500 * 2 ** 20;
const ASKED_MS = 30e3;
const KEPT_DAYS = 7;
const NAME_MOST = 100;

export type Picker = { files: string[]; opened: (no: string | null) => void };

type Coming = { owner: Owner; name: string; done: Promise<undefined>; end: () => void };

const COMING = new Map<string, Coming>();
const LAST = new WeakMap<Owner, number>();

function real(file: string): string | null {
  try {
    return fs.realpathSync(file);
  } catch {
    return null;
  }
}

export function to_upload(file: string, folders: string[]): string {
  const at = path.isAbsolute(file) ? real(file) : null;
  const from = [...folders, DOWNLOADED].map((folder) => ({ folder, real: real(folder) }));
  const inner = from.flatMap((f) => (at !== null && f.real !== null ? [path.relative(f.real, at)] : [])).find((x) => x !== "" && !path.isAbsolute(x) && x.split(path.sep)[0] !== "..");
  if (at === null || inner === undefined || inner.split(path.sep).some((part) => part.startsWith(".")) || !fs.statSync(at).isFile()) {
    throw new Error("Nothing was uploaded: " + file + " isn't a file you may upload. It has to be on the server's computer, by its full path, in " + from.map((f) => f.folder).join(" or ") + ", and not hidden. Copy it to the first of these.");
  }
  return at;
}

function clean(name: string): string {
  return path.basename(name).replace(/[^\p{L}\p{N} ._()-]/gu, "_").replace(/^\.+/, "").slice(-NAME_MOST).trim() || "download";
}

export namespace Downloads {

  export function begins(guid: string, name: string, owner: Owner | null): boolean {
    if (owner === null || owner.passes || (owner.hand === null && owner.at < Date.now() - ASKED_MS)) {
      return false;
    }
    const { promise: done, resolve: end } = Promise.withResolvers<undefined>();
    COMING.set(guid, { owner, name: clean(masked(name)), done, end: () => end(undefined) });
    LAST.set(owner, Date.now());
    return true;
  }

  export function goes_on({ guid, receivedBytes, state }: { guid: string; receivedBytes: number; state: "inProgress" | "completed" | "canceled" }): boolean {
    const it = COMING.get(guid);
    if (it === undefined && state === "completed") {
      // refused, but here before Chrome heard so
      fs.rmSync(path.join(DOWNLOADED, guid), { force: true });
    }
    if (it === undefined || (state === "inProgress" && receivedBytes <= DOWNLOAD_MOST)) {
      return true;
    }
    COMING.delete(guid);
    if (state === "completed") {
      const to = path.join(DOWNLOADED, guid.slice(0, 8), it.name);
      fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
      fs.renameSync(path.join(DOWNLOADED, guid), to);
      it.owner.said.push("Downloaded, kept for " + KEPT_DAYS + " days: " + to);
    } else {
      it.owner.said.push("The download of " + it.name + (state === "canceled" ? " was cancelled." : " was over " + DOWNLOAD_MOST / 2 ** 20 + " MB, and was cancelled."));
    }
    it.end();
    return state !== "inProgress";
  }

  export function began(owner: Owner, since: number): boolean {
    return (LAST.get(owner) ?? 0) >= since;
  }

  export async function here(owner: Owner, ms: number): Promise<void> {
    const mine = [...COMING.values()].filter((it) => it.owner === owner);
    if (mine.length > 0) {
      await Promise.race([Promise.all(mine.map((it) => it.done)), Bun.sleep(ms)]);
      mine.filter((it) => [...COMING.values()].includes(it)).forEach((it) => owner.said.push(it.name + " is still coming down: a later answer says when it is here."));
    }
  }

  export function none_left(): void {
    COMING.forEach((it) => it.end());
    COMING.clear();
  }

  export function sweep(): void {
    for (const name of fs.existsSync(DOWNLOADED) ? fs.readdirSync(DOWNLOADED) : []) {
      const file = path.join(DOWNLOADED, name);
      if (fs.statSync(file).mtimeMs < Date.now() - KEPT_DAYS * 24 * 3600e3) {
        fs.rmSync(file, { recursive: true });
      }
    }
  }

}
