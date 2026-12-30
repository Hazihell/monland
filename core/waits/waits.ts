import { z } from "zod";
import { Disk } from "../disk/disk.ts";
import { body, posted, type Route } from "../http/http.ts";
import type { MonId } from "../../lib/ids.ts";
import type { Api, Waiting } from "../../protocol/app.ts";

type Own = Extract<Waiting, { $: "own" }>;

// to: what it is about, a page of the app; say: what the mon has to be told of it
type Asked = Pick<Own, "key" | "text" | "to" | "options" | "say"> & { note: string };

const KEPT = z.object({ text: z.string(), note: z.string(), to: z.string(), options: z.array(z.string()).optional(), say: z.string().optional() });
const ROW = z.object({ mon: z.string(), key: z.string(), since: z.number(), kept: Disk.json(KEPT) });
type Row = z.infer<typeof ROW>;

export const NOTE = 2000;
const SHORT = 80;

const AT = /^\/api\/mons\/[^/]+\/waits$/;

let ALL: Row[] | null = null;
let CHANGED: () => void = () => {};

function all(): Row[] {
  if (ALL === null) {
    Disk.open().run("create table if not exists waits (mon text not null, key text not null, since integer not null, kept text not null, primary key (mon, key))");
    ALL = Disk.readable(Disk.open().query("select * from waits order by since, key").all(), (x) => Disk.row("waits", ROW, x));
  }
  return ALL;
}

export namespace Waits {

  // of what it asks. A short question needs its title to be understood; a long
  // one stands alone, so its answer stays good under another title
  export function stamp({ since: _, mark: __, asks, ...rest }: { since: number; mark?: string; text: string; asks?: string; note?: string; options?: string[] }): string {
    const words = asks === undefined || asks.length <= SHORT ? { ...rest, asks } : { ...rest, text: asks };
    const keys = new Set<string>();
    JSON.stringify(words, (key, x: unknown) => {
      keys.add(key);
      return x;
    });
    return Bun.hash(JSON.stringify(words, [...keys].sort())).toString(36);
  }

  export function watch(changed: () => void): void {
    CHANGED = changed;
  }

  export function of(mon: string): Own[] {
    return all().filter((w) => w.mon === mon).map(({ key, since, kept: { note, ...kept } }) => ({ $: "own", key, since, ...kept, noted: note !== "", stamp: stamp({ since, ...kept, note }) }));
  }

  export function put(mon: MonId, { key, ...kept }: Asked, since: number): void {
    const rest = all().filter((w) => w.mon !== mon || w.key !== key);
    Disk.open().query("insert or replace into waits (mon, key, since, kept) values (?, ?, ?, ?)").run(mon, key, since, JSON.stringify(kept));
    ALL = [...rest, { mon, key, since, kept }];
    CHANGED();
  }

  export function done(mon: string, key: string): void {
    gone("mon = ? and key = ?", [mon, key], (w) => w.mon === mon && w.key === key);
  }

  export function drop(mon: string): void {
    gone("mon = ?", [mon], (w) => w.mon === mon);
  }

  export const ROUTE: Route = posted(AT, body(z.object({ done: z.string() })), ({ done: key }, _, at) => {
    done(at.split("/")[3], key);
    return Response.json({});
  }, (req, at) => {
    const note = all().find((w) => w.mon === at.split("/")[3] && w.key === new URL(req.url).searchParams.get("key"))?.kept.note;
    return note === undefined ? Response.json({ error: "This is done." }, { status: 404 }) : Response.json({ note } satisfies Api["/api/mons/:id/waits"], { headers: { "cache-control": "no-store" } });
  });

}

function gone(where: string, named: string[], is: (w: Row) => boolean): void {
  if (all().some(is)) {
    Disk.open().query("delete from waits where " + where).run(...named);
    ALL = all().filter((w) => !is(w));
    CHANGED();
  }
}
