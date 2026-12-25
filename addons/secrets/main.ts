import * as fs from "node:fs";
import * as path from "node:path";
import type { ToExtension } from "../../protocol/extension.ts";

type Secret = { name: string; label: string };
type Job = { key: string; mon: string; submon?: string; title: string; why: string; secrets: Secret[]; said?: string; files?: string[] };
type Answer = { ok: boolean; why?: string };

const KEPT_MS = 24 * 3600e3;
const SWEEP_MS = 60e3;
const TELL_AGAIN_MS = 60e3;
const TELL_TIMES = 24 * 60;

const WAITING = "waiting.json";
// Monland's backups leave this folder out, so no copy outlives the file
const FILES = path.resolve("nobackup");

const JOBS = new Map<string, Job>();
const TYPED = new Map<string, Record<string, string>>();
const ASKED = new Map<string, (answer: Answer) => void>();

function send(msg: object): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function request(msg: object): Promise<Answer> {
  const id = crypto.randomUUID();
  const { promise, resolve } = Promise.withResolvers<Answer>();
  ASKED.set(id, resolve);
  send({ ...msg, id });
  return promise;
}

function write(): void {
  fs.writeFileSync(WAITING + ".new", JSON.stringify([...JOBS.values()]), { mode: 0o600 });
  fs.renameSync(WAITING + ".new", WAITING);
}

async function show(job: Job, wrong?: string): Promise<void> {
  const typed = TYPED.get(job.key) ?? {};
  const field = ({ name, label }: Secret): object => ({ $: "secret", key: name, label, ...(typed[name] !== undefined ? { info: "Typed. Type it again to change it." } : wrong !== undefined ? { info: "Still needed." } : {}) });
  const { ok, why } = await request({ $: "card", mon: job.mon, card: { key: job.key, title: job.title, waits: true, blocks: [
    { $: "text", text: job.why },
    { $: "inputs", fields: job.secrets.map(field) },
    { $: "text", text: wrong ?? "One line each: a key of several lines doesn't fit. Saved to a private file on the server's computer, not in the chat. The mon gets the file's path to use in its commands. Deleted after 24 hours." },
    { $: "buttons", buttons: [{ action: "save", label: "Save", look: "main" }, { action: "no", label: "Decline", look: "plain" }] },
  ] } });
  if (!ok) {
    throw new Error("The card couldn't be shown: " + why);
  }
}

async function show_again(job: Job, wrong?: string): Promise<void> {
  await show(job, wrong).catch((err: unknown) => end(job, "nothing was saved. " + told(err)));
}

async function ask(msg: Extract<ToExtension, { $: "call" }>): Promise<string> {
  const { title, why, secrets } = msg.input as Pick<Job, "title" | "why" | "secrets">;
  const job: Job = { key: crypto.randomUUID(), mon: msg.mon, ...(msg.submon === undefined ? {} : { submon: msg.submon }), title, why, secrets };
  JOBS.set(job.key, job);
  try {
    write();
    await show(job);
  } catch (err) {
    JOBS.delete(job.key);
    write();
    throw err;
  }
  return "The user has the card. End your turn: you are told once they saved or declined.";
}

async function pressed(key: string, action: string, values: Record<string, unknown>): Promise<void> {
  const job = JOBS.get(key);
  if (job === undefined || job.said !== undefined) {
    return;
  }
  if (action !== "save") {
    await end(job, "the user declined. Don't ask for it in the chat.");
    return;
  }
  const typed = { ...TYPED.get(key) };
  for (const { name } of job.secrets) {
    const value = values[name];
    if (typeof value === "string" && value !== "") {
      typed[name] = value;
    }
  }
  TYPED.set(key, typed);
  if (job.secrets.some(({ name }) => typed[name] === undefined)) {
    await show_again(job, "Not saved yet: one is still needed.");
    return;
  }
  try {
    job.files = save(job.secrets.map(({ name }) => [name, typed[name]]));
  } catch (err) {
    console.error(told(err));
    await show_again(job, "It couldn't be saved: the server's disk can't be written to. Free some space, then press Save again.");
    return;
  }
  await end(job, "the user saved it, for 24 hours:\n" + job.files.join("\n"));
}

// a folder's name is when it was made: its own times change when a file in it goes
function save(values: Array<[string, string]>): string[] {
  const dir = path.join(FILES, Date.now() + "-" + crypto.randomUUID().slice(0, 8));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    return values.map(([name, value]) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, value, { mode: 0o600, flag: "wx" });
      return file;
    });
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

// one that can't be deleted doesn't keep the others
function sweep(kept = KEPT_MS): void {
  for (const name of fs.existsSync(FILES) ? fs.readdirSync(FILES) : []) {
    if (!(parseInt(name) > Date.now() - kept)) {
      attempt(() => fs.rmSync(path.join(FILES, name), { recursive: true, force: true }));
    }
  }
}

// its card goes now; it stays written down until the mon was told
async function end(job: Job, said: string): Promise<void> {
  job.said = said;
  TYPED.delete(job.key);
  attempt(write);
  void request({ $: "uncard", card: job.key });
  for (let times = 0; times < TELL_TIMES; times++) {
    const { ok, why } = await request({ $: "tell", mon: job.mon, ...(job.submon === undefined ? {} : { submon: job.submon }), text: JSON.stringify(job.title) + ": " + said });
    if (ok) {
      break;
    }
    console.error("couldn't tell the mon: " + why);
    await Bun.sleep(TELL_AGAIN_MS);
  }
  JOBS.delete(job.key);
  attempt(write);
}

function again(): void {
  attempt(() => {
    const left: unknown = fs.existsSync(WAITING) ? JSON.parse(fs.readFileSync(WAITING, "utf8")) : [];
    (left as Job[]).forEach((job) => JOBS.set(job.key, job));
  });
  for (const job of JOBS.values()) {
    const gone = job.files?.some((file) => !fs.existsSync(file)) === true;
    void (job.said === undefined ? show_again(job) : end(job, gone ? "the user saved it, but it was deleted before you could be told. Ask again if you still need it." : job.said));
  }
}

function told(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function attempt(run: () => void): void {
  try {
    run();
  } catch (err) {
    console.error(told(err));
  }
}

attempt(() => sweep());
setInterval(() => attempt(() => sweep()), SWEEP_MS);

for await (const line of console) {
  const got: unknown = JSON.parse(line);
  const msg = got as ToExtension;
  switch (msg.$) {
    case "hello":
      send({ $: "ready" });
      again();
      break;
    case "ping":
      send({ $: "pong" });
      break;
    case "stop":
      // turned off, it couldn't delete them in time
      if (msg.why !== "update") {
        attempt(() => sweep(-Infinity));
      }
      process.exit(0);
    case "answer":
      ASKED.get(msg.id)?.(msg);
      ASKED.delete(msg.id);
      break;
    case "act":
      void pressed(msg.card, msg.action, msg.values);
      break;
    case "call":
      void ask(msg).then((text) => ({ text, fail: false }), (err: unknown) => ({ text: told(err), fail: true })).then((out) => send({ $: "result", id: msg.id, out }));
      break;
  }
}
process.exit(0);
