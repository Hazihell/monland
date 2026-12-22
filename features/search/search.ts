import { Database } from "bun:sqlite";
import { setImmediate } from "node:timers/promises";
import { z } from "zod";
import { err_why } from "../../lib/err.ts";
import { day_utc } from "../../lib/time.ts";
import { Memory } from "../../core/memory/memory.ts";
import { Team } from "../../core/team/team.ts";
import { tool_def, type ToolDef } from "../../core/tools/tools.ts";

const HIT = z.object({ id: z.number(), date: z.string(), kind: z.string(), text: z.string() });

type Hit = z.infer<typeof HIT>;

const LAST = z.object({ id: z.number() });

type Options = { since?: string; until?: string; limit?: number; after?: number };

export namespace Search {

  export const TOOLS: ToolDef[] = [
    tool_def({
      name  : "zoom",
      info  : "Open the line id+n of the view into the two lines of n/2 under it; n = 1 gives the message whole, with its images. A long text comes in pages from character at, saying where to go on. With mon, a line of that mon's memory, by its name.",
      input : z.object({ id: z.int(), n: z.int().optional(), at: z.int().optional(), mon: z.string().optional() }),
      who   : ["mon", "submon"],
      needs : ["memory"],
      rerun : true,
      run   : (args, call) => {
        const them = args.mon === undefined ? null : Team.by_name(args.mon);
        const there = args.mon === undefined ? call.seat : them === null || them.archived !== null ? undefined : call.tools.mons.get(them.id);
        if (there === undefined) {
          return { text: "No mon " + (args.mon ?? "") + " in the team.", fail: true };
        }
        const [n, at] = [args.n ?? 1, args.at ?? 0];
        const imgs = n === 1 && at === 0 ? Memory.images(there.mem, args.id) : [];
        return { text: Memory.zoom(there.mem, args.id, n, at), fail: false, imgs };
      },
    }),
    tool_def({
      name  : "search",
      info  : "Search every message in this chat for a literal, case-insensitive word or phrase (1–500 characters), however old. Returns oldest first: message id, UTC date, kind and a short matching excerpt; zoom(id, 1) opens the full message. since/until are inclusive YYYY-MM-DD dates. limit defaults to 20, at most 100. after continues after a message id. No regular expressions.",
      input : z.object({ query: z.string(), since: z.string().optional(), until: z.string().optional(), limit: z.int().optional(), after: z.int().optional() }),
      who   : ["mon", "submon"],
      needs : ["memory"],
      rerun : true,
      run   : async (args, call) => {
        try {
          const found = await find(call.seat.mem, args.query, args, call.signal);
          const lines = found.hits.map((hit) => "#" + hit.id + " " + hit.date.slice(0, 10) + " " + hit.kind + ": " + hit.text);
          return { text: lines.length === 0 ? "Nothing in this chat matches." : lines.join("\n") + (found.more ? "\n(more matched: continue with after=" + found.hits.at(-1)?.id + ", or narrow the dates.)" : ""), fail: false };
        } catch (err) {
          return { text: err_why(err), fail: true };
        }
      },
    }),
    tool_def({
      name  : "date",
      info  : "The date and time of message id.",
      input : z.object({ id: z.int() }),
      who   : ["mon", "submon"],
      needs : ["memory"],
      rerun : true,
      run   : (args, call) => ({ text: Memory.date(call.seat.mem, args.id), fail: false }),
    }),
  ];

  async function find(mem: Memory, query: string, opts: Options, signal: AbortSignal): Promise<{ hits: Hit[]; more: boolean }> {
    if (query.trim() === "" || query.length > 500) {
      throw new Error("Give a word or phrase of 1 to 500 characters.");
    }
    const day = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && day_utc(s) === s;
    if ((opts.since !== undefined && !day(opts.since)) || (opts.until !== undefined && !day(opts.until)) || (opts.since !== undefined && opts.until !== undefined && opts.since > opts.until)) {
      throw new Error("Use valid YYYY-MM-DD dates, since no later than until.");
    }
    const limit = opts.limit ?? 20;
    const after = opts.after ?? -1;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(after) || after < -1) {
      throw new Error("limit must be 1 to 100; after must be a message id (or -1).");
    }
    const db = new Database(mem.dir + "/search.sqlite", { create: true });
    try {
      db.run("CREATE VIRTUAL TABLE IF NOT EXISTS messages USING fts5(text, original UNINDEXED, date UNINDEXED, kind UNINDEXED, tokenize='trigram')");
      const last = () => LAST.parse(db.query("SELECT coalesce(max(rowid), -1) AS id FROM messages").get()).id;
      const insert = db.query("INSERT INTO messages(rowid, text, original, date, kind) VALUES (?, ?, ?, ?, ?)");
      const end = mem.count;
      while (last() + 1 < end) {
        signal.throwIfAborted();
        db.transaction(() => {
          const start = last() + 1;
          for (let i = start; i < Math.min(start + 256, end); i++) {
            const root = Memory.at(mem, i);
            insert.run(i, root.text.toLowerCase(), root.text, root.date, root.kind);
          }
        })();
        await setImmediate();
      }
      signal.throwIfAborted();
      const want = query.toLowerCase();
      const indexed = Array.from(want).length >= 3;
      const match = indexed ? 'messages MATCH ? AND ' : '';
      const sql = "SELECT rowid AS id, date, kind, original AS text FROM messages WHERE " + match + "rowid > ? AND rowid < ? AND substr(date, 1, 10) >= ? AND substr(date, 1, 10) <= ? AND instr(text, ?) > 0 ORDER BY rowid LIMIT ?";
      const params = [after, end, opts.since ?? "", opts.until ?? "9999-12-31", want, limit + 1];
      const rows = db.query(sql).all(...(indexed ? ['"' + want.replaceAll('"', '""') + '"', ...params] : params)).map((x) => HIT.parse(x));
      const hits = rows.slice(0, limit).map((row) => {
        const at = row.text.toLowerCase().indexOf(want);
        const start = Math.max(0, at - 60);
        return { ...row, text: (start > 0 ? "…" : "") + row.text.slice(start, start + 240).replace(/\s+/g, " ") + (row.text.length > start + 240 ? "…" : "") };
      });
      return { hits, more: rows.length > limit };
    } finally {
      db.close();
    }
  }

}
