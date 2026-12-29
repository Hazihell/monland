import type { CalledOut, Known, ToAddon } from "../../protocol/addon.ts";
import { answered, changed, item_said, list_said, named, state_of, text_of, told, waits_of, type Args, type By, type GivenItem } from "./list.ts";
import { refuse, type Answer } from "./spec.ts";
import { adopt, id_of, kept, load, read, save, sweep, type Kept, type Whose } from "./store.ts";

type Call = Extract<ToAddon, { $: "call" }>;

const TOOL = { mon: "todo__list", submon: "todo__steps" };

let MONS: Known[] = [];
const PUT = new Set<string>();
const ASKED = new Map<string, (there: boolean) => void>();
let last: Promise<void> = Promise.resolve();

function send(msg: object): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function show(x: Kept): void {
  const items = told(x.items);
  PUT.add(id_of(x));
  send({
    $: "put", id: "put " + id_of(x), mon: x.mon, submon: x.submon, state: state_of(items), text: text_of(items, x.submon === undefined ? TOOL.mon : TOOL.submon),
    ...(x.submon === undefined ? { waits: waits_of(items) } : {}),
  });
}

const basics = ({ id, text, state, topic }: GivenItem): GivenItem => ({ id, text, state, topic });

function called(call: Call, stored: By["stored"]): CalledOut {
  const whose: Whose = call.submon === undefined ? { mon: call.mon } : { mon: call.mon, submon: call.submon };
  const was = read(whose);
  const kept_as = (args: Args, who: By["who"]): Kept => {
    const now = { ...was, ...changed(was, args, { who, now: Date.now(), stored }) };
    if (args.action !== "show") {
      save(now);
      show(now);
    }
    return now;
  };
  switch (call.tool) {
    case "list":
    case "steps": {
      const args = call.input as Args;
      const items = told(kept_as(call.tool === "steps" ? { ...args, items: args.items?.map(basics) } : args, "mon").items);
      return said(args.action === "show" && args.id !== undefined ? item_said(named(items, args.id)) : list_said(items, args.action === "show"));
    }
    case "change": {
      const args = call.input as Args;
      kept_as({ ...args, items: args.items?.map(basics) }, "user");
      return said("");
    }
    case "done": {
      const { text, note } = named(was.items, Number(call.input.key));
      refuse((text !== call.input.text || note !== call.input.note) && "This changed as you pressed Done, so nothing was done: read it again.");
      kept_as({ action: "update", items: [{ id: Number(call.input.key), state: "done" }] }, "user");
      return said("");
    }
    case "whole":
      return said(JSON.stringify(named(told(was.items), Number(call.input.id))));
    case "answer": {
      const archived = MONS.find((m) => m.id === call.mon && m.archived);
      if (archived !== undefined) {
        throw new Error(archived.name + " is archived: restore it in Settings to answer it.");
      }
      const { list, told: say } = answered(was, call.mon, call.input as Answer & { item: number }, Date.now());
      const now = { ...was, ...list };
      save(now);
      show(now);
      return { ...said(""), say };
    }
    default:
      throw new Error("There is no " + call.tool + ".");
  }
}

function said(text: string): CalledOut {
  return { text, fail: false };
}

function is_there(link: string): Promise<boolean> {
  const id = crypto.randomUUID();
  const { promise, resolve } = Promise.withResolvers<boolean>();
  ASKED.set(id, resolve);
  send({ $: "file", id, link });
  return promise;
}

function links_in(input: object): string[] {
  const links = new Set<string>();
  JSON.stringify(input, (_, x: unknown) => {
    typeof x === "string" && x.startsWith("/media/") && links.add(x);
    return x;
  });
  return [...links];
}

async function tried(call: Call): Promise<CalledOut> {
  try {
    const links = links_in(call.input);
    const there = await Promise.all(links.map(is_there));
    return called(call, (link) => links.some((x, at) => x === link && there[at]));
  } catch (err) {
    return { text: err instanceof Error ? err.message : String(err), fail: true };
  }
}

for await (const line of console) {
  const got: unknown = JSON.parse(line);
  const msg = got as ToAddon;
  switch (msg.$) {
    case "hello":
      load();
      adopt(msg.old ?? []);
      send({ $: "ready" });
      break;
    case "ping":
      send({ $: "pong" });
      break;
    case "stop":
      process.exit(0);
    case "answer":
      ASKED.get(msg.id)?.(msg.value !== undefined);
      ASKED.delete(msg.id);
      msg.ok || console.error(msg.id + ": " + msg.why);
      break;
    case "mons": {
      MONS = msg.mons;
      const here = new Set<string>(MONS.flatMap((m) => [m.id, ...m.submons.map((s) => s.id)]));
      sweep(here, Date.now());
      kept().filter((x) => here.has(id_of(x)) && !PUT.has(id_of(x))).forEach(show);
      break;
    }
    case "call":
      // one after the other, as the second may be about what the first adds
      last = last.then(async () => send({ $: "result", id: msg.id, out: await tried(msg) }));
      break;
  }
}
process.exit(0);
