import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Cdp, type Cookie, type Event } from "./cdp.ts";
import type { MonId } from "./tabs.ts";
import { DOWNLOADED, NOBACKUP } from "./files.ts";
import { read_sealed, write_sealed } from "./sealed.ts";
import { unlock } from "./secrets.ts";
import { log, request } from "./wire.ts";
import type { Locale } from "../../protocol/extension.ts";

const LINUX = process.platform === "linux";
const START_MS = 30e3;
const STOP_MS = 4e3;
const TAIL = 2000;

// not in data: a socket's path has room for about 100 characters
export const RUN = path.join(process.env.XDG_RUNTIME_DIR ?? os.tmpdir(), "monland-browser-" + Bun.hash(process.cwd()).toString(36));
const COOKIE_KEY = "key of the kept sign-ins";

const PROGRAMS = {
  linux  : ["brave-browser", "brave", "google-chrome-stable", "google-chrome", "microsoft-edge-stable", "microsoft-edge", "chromium", "chromium-browser"],
  darwin : ["Brave Browser", "Google Chrome", "Microsoft Edge", "Chromium"].map((name) => "/Applications/" + name + ".app/Contents/MacOS/" + name),
  win32  : ["BraveSoftware\\Brave-Browser\\Application\\brave.exe", "Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe", "Chromium\\Application\\chrome.exe"]
    .flatMap((file) => [process.env.PROGRAMFILES ?? "C:\\Program Files", "C:\\Program Files (x86)", process.env.LOCALAPPDATA ?? ""].map((dir) => dir + "\\" + file)),
};

const VERSION = "159.0.8154.112";
const DOWNLOADS: Record<string, { at: string; sha256: string; program: string }> = {
  "linux-x64"    : { at: "linux64", sha256: "6b10f4a9d82f26bff4c2ad4884f3ff955245de7cd8c9ec0745eee485fdd2f4eb", program: "chrome" },
  "linux-arm64"  : { at: "linux-arm64", sha256: "e843c235a8544e90d5db31d8113d49b3cffc40e57e3701280791a455c2994b5d", program: "chrome" },
  "darwin-arm64" : { at: "mac-arm64", sha256: "5e17989f49537c43cc79c976d395f59fdae24d3e5c819922fd7ead662d9ad743", program: "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" },
  "darwin-x64"   : { at: "mac-x64", sha256: "01d22a50096e9d46979845ec0b71ae54c2bc13334a474575ef7c7bd3f6c3a2dd", program: "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" },
  "win32-x64"    : { at: "win64", sha256: "15213afbf51b58d415731ad42d53fac7e2151b534c4325c2b14c5899e9ca9f31", program: "chrome.exe" },
  "win32-arm64"  : { at: "win64", sha256: "15213afbf51b58d415731ad42d53fac7e2151b534c4325c2b14c5899e9ca9f31", program: "chrome.exe" },
};

const OWN = DOWNLOADS[process.platform + "-" + process.arch] as typeof DOWNLOADS[string] | undefined;

export type Chrome = { cdp: Cdp; url: string; stop: () => Promise<void>; keep: () => Promise<void> };

function own_program(): string | null {
  return OWN === undefined ? null : path.resolve(NOBACKUP, "chrome-" + VERSION, "chrome-" + OWN.at, OWN.program);
}

export function program(set: string): string | null {
  if (set !== "") {
    return set;
  }
  const known = PROGRAMS[process.platform as keyof typeof PROGRAMS] as string[] | undefined ?? [];
  const found = known.map((name) => (LINUX ? Bun.which(name) : name)).find((file) => file !== null && fs.existsSync(file));
  const own = own_program();
  return found ?? (own !== null && fs.existsSync(own) ? own : null);
}

export async function download(on: (done: number, total: number) => void): Promise<void> {
  if (OWN === undefined) {
    throw new Error("there is no Chrome to download for this computer");
  }
  const res = await fetch("https://storage.googleapis.com/chrome-for-testing-public/" + VERSION + "/" + OWN.at + "/chrome-" + OWN.at + ".zip");
  if (!res.ok || res.body === null) {
    throw new Error("the download answered " + res.status);
  }
  fs.mkdirSync(NOBACKUP, { recursive: true });
  const [zip, to, part] = ["chrome.zip", "chrome-" + VERSION, "chrome.part"].map((name) => path.join(NOBACKUP, name));
  const [hash, file, total] = [new Bun.CryptoHasher("sha256"), Bun.file(zip).writer(), Number(res.headers.get("content-length"))];
  let done = 0;
  for await (const piece of res.body) {
    hash.update(piece);
    void file.write(piece);
    await file.flush();
    on(done += piece.length, total);
  }
  await file.end();
  try {
    if (hash.digest("hex") !== OWN.sha256) {
      throw new Error("what was downloaded isn't the Chrome expected");
    }
    fs.rmSync(part, { recursive: true, force: true });
    if (process.platform === "darwin") {
      const p = Bun.spawnSync(["ditto", "-x", "-k", zip, part]);
      if (!p.success) {
        throw new Error("it can't be unpacked: " + p.stderr.toString().trim());
      }
    } else {
      await new Bun.Archive(await Bun.file(zip).bytes()).extract(part);
    }
    fs.renameSync(part, to);
  } finally {
    fs.rmSync(zip, { force: true });
    fs.rmSync(part, { recursive: true, force: true });
  }
}

export function end_leftovers(): void {
  for (const file of fs.existsSync(RUN) ? fs.readdirSync(RUN).filter((name) => name.endsWith(".pid")) : []) {
    const pid = Number(fs.readFileSync(path.join(RUN, file), "utf8"));
    const args = process.platform === "win32" || !(pid > 1) ? "" : Bun.spawnSync(["ps", "-o", "args=", "-p", String(pid)]).stdout.toString();
    if (args.includes(process.cwd()) || /agent-browser|Xvfb/.test(args)) {
      process.kill(pid, "SIGKILL");
    }
  }
  fs.rmSync(RUN, { recursive: true, force: true });
}

function runs(name: string, pid: number): void {
  fs.mkdirSync(RUN, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(RUN, name + ".pid"), String(pid));
}

export function no_window(): string | null {
  const why = "The browser has no window here, and some sites, such as Google Search, refuse that";
  return !LINUX ? why + "." : Bun.which("Xvfb") === null ? why + ": install Xvfb (on Ubuntu: sudo apt install xvfb)." : null;
}

type Screen = { display: string; key: string; end: () => void };

// without a key, every account on the computer can look at the screen
function screen_key(): string {
  const file = path.join(RUN, "screen.key");
  const sized = (part: Uint8Array) => Buffer.concat([Buffer.from([part.length >> 8, part.length & 255]), part]);
  const any_host = Buffer.from([255, 255]);
  fs.mkdirSync(RUN, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, Buffer.concat([any_host, ...["", "", "MIT-MAGIC-COOKIE-1"].map((x) => sized(Buffer.from(x))), sized(crypto.getRandomValues(new Uint8Array(16)))]), { mode: 0o600 });
  return file;
}

async function screen(): Promise<Screen | null> {
  const xvfb = LINUX ? Bun.which("Xvfb") : null;
  if (xvfb === null) {
    return null;
  }
  const key = screen_key();
  const p = Bun.spawn([xvfb, "-auth", key, "-displayfd", "1", "-screen", "0", "1280x900x24", "-nolisten", "tcp", "-nolisten", "unix"], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  runs("screen", p.pid);
  const { value } = await p.stdout.getReader().read();
  const display = /\d+/.exec(new TextDecoder().decode(value))?.[0];
  return display === undefined ? null : { display: ":" + display, key, end: () => p.kill() };
}

function why_not(said: string, code: number | null): string {
  if (/as root without --no-sandbox/i.test(said)) {
    return "it doesn't run as root: run Monland as another user";
  }
  if (/no usable sandbox/i.test(said)) {
    return "this system doesn't let it run its sandbox: install Chrome or Brave from its own package, which is allowed to";
  }
  return (code === null ? "it didn't start in " + START_MS / 1e3 + " s" : "it ended with code " + code) + (said === "" ? "" : ": " + said.slice(-300));
}

function spawned(drawn: Screen | null, { languages, zone }: Locale, file: string, args: string[]) {
  const env = {
    ...process.env, TZ: zone,
    ...(languages.length === 0 ? {} : { LANGUAGE: languages.join(":").replaceAll("-", "_") }),
    ...(drawn === null ? {} : { DISPLAY: drawn.display, XAUTHORITY: drawn.key }),
  };
  try {
    return Bun.spawn([file, ...args], { env, stdin: "ignore", stdout: "ignore", stderr: "pipe", windowsHide: true });
  } catch {
    drawn?.end();
    throw new Error(file + " can't be started: see Browser program in the extension's settings.");
  }
}

async function vault_key(mon: MonId): Promise<{ raw: Buffer<ArrayBuffer>; saved: boolean }> {
  const { ok, value } = await request({ $: "read", mon, name: COOKIE_KEY, why: "" });
  const raw = ok && value !== undefined ? Buffer.from(value, "base64") : crypto.getRandomValues(Buffer.alloc(32));
  return { raw, saved: ok || (await request({ $: "save", name: COOKIE_KEY, value: raw.toString("base64"), guarded: false })).ok };
}

// with 0 for it, Chrome chooses one itself and tells every page it is automated
function free_port(): number {
  const held = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  held.stop(true);
  return held.port;
}

export async function start(file: string, locale: Locale, mon: MonId, on: (event: Event) => void): Promise<Chrome> {
  const kind = /brave|edge|chromium|chrome/.exec(path.basename(file).toLowerCase())?.[0] ?? "other";
  const profile = path.resolve(NOBACKUP, "profile-" + kind);
  fs.mkdirSync(path.join(profile, "Default"), { recursive: true, mode: 0o700 });
  for (const stale of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
    fs.rmSync(path.join(profile, stale), { force: true });
  }
  const preferences = path.join(profile, "Default", "Preferences");
  if (!fs.existsSync(preferences)) {
    const no = { geolocation: 2, notifications: 2, media_stream_camera: 2, media_stream_mic: 2 };
    fs.writeFileSync(preferences, JSON.stringify({ credentials_enable_service: false, autofill: { profile_enabled: false, credit_card_enabled: false }, profile: { password_manager_enabled: false, default_content_setting_values: no } }));
  }
  const vault = await vault_key(mon);
  try {
    unlock(vault.raw, vault.saved ? path.resolve(NOBACKUP, "hidden") : null);
  } catch (err) {
    log("the marks of passwords typed before couldn't be read: " + String(err));
  }
  const drawn = await screen();
  const p = spawned(drawn, locale, file, [
    ...(drawn === null ? ["--headless=new"] : []), "--user-data-dir=" + profile, "--remote-debugging-port=" + free_port(), "--password-store=basic", "--use-mock-keychain",
    "--no-first-run", "--no-default-browser-check", "--no-startup-window", "--hide-crash-restore-bubble", "--disable-gpu", "--window-size=1280,900", "--window-position=0,0",
    ...(locale.languages.length === 0 ? [] : ["--lang=" + locale.languages[0], "--accept-lang=" + locale.languages.join()]),
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
  ]);
  runs("browser", p.pid);
  let said = "";
  let url: string | undefined;
  void (async () => {
    for await (const piece of p.stderr) {
      said = (said + new TextDecoder().decode(piece)).slice(-TAIL);
      url ??= /^DevTools listening on (ws:\S+)$/m.exec(said)?.[1];
    }
  })();
  void p.exited.then(() => drawn?.end());
  const till = Date.now() + START_MS;
  while (url === undefined) {
    if (p.exitCode !== null || p.signalCode !== null || Date.now() > till) {
      p.kill("SIGKILL");
      throw new Error(path.basename(file) + " can't be used: " + why_not(said.trim(), p.exitCode));
    }
    await Bun.sleep(20);
  }
  const cdp = await Cdp.to(url, on);
  cdp.tell("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: DOWNLOADED, eventsEnabled: true });
  const jar = await cookies(cdp, vault, path.join(NOBACKUP, "sign-ins-" + kind));
  return {
    cdp,
    url,
    keep : jar,
    stop : async () => {
      await jar();
      cdp.tell("Browser.close");
      await Promise.race([p.exited, Bun.sleep(STOP_MS)]);
      p.kill("SIGKILL");
      await p.exited;
    },
  };
}

// Chrome drops session cookies as it ends, and writes the others only every
// half a minute
async function cookies(cdp: Cdp, { raw, saved }: { raw: Buffer<ArrayBuffer>; saved: boolean }, file: string): Promise<() => Promise<void>> {
  try {
    const kept = read_sealed(file, raw);
    kept !== null && await cdp.send("Storage.setCookies", { cookies: kept });
  } catch (err) {
    log("the kept sign-ins couldn't be given back: " + String(err));
  }
  let last = "";
  return async () => {
    if (!saved) {
      return;
    }
    try {
      const all = (await cdp.send("Storage.getCookies")).cookies.map(({ session, expires, ...c }: Cookie) => ({ ...c, ...(session ? {} : { expires }) }));
      const text = JSON.stringify(all);
      if (text !== last) {
        last = text;
        write_sealed(file, raw, all);
      }
    } catch (err) {
      log("the sign-ins couldn't be kept: " + String(err));
    }
  };
}
