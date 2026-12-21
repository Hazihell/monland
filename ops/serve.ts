import * as fs from "node:fs";
import { Capacity, Cleanup, Submon, Submons, SubmonTool } from "../features/submons/submons.ts";
import { Memory } from "../core/memory/memory.ts";
import { Owner } from "../core/auth/auth.ts";
import { Push } from "../core/push/push.ts";
import { Reap } from "./reap.ts";
import * as TeamAdmin from "../features/team-admin/team-admin.ts";
import { SignIns } from "../features/providers/providers.ts";
import { Team } from "../core/team/team.ts";
import { Holders } from "../core/holders/holders.ts";
import * as Lock from "./lock.ts";
import * as Service from "../core/service/service.ts";
import * as Pins from "../features/pins/pins.ts";
import { SUBMON_TODO, Todo, TODO } from "../features/todo/todo.ts";
import { DEVICE_TOOLS, Tools, type ToolDef } from "../core/tools/tools.ts";
import * as Timers from "../features/timers/timers.ts";
import { Search } from "../features/search/search.ts";
import { Script, Tokens } from "../features/scripts/scripts.ts";
import * as Http from "../core/http/http.ts";
import * as config from "../core/config/config.ts";
import { err_stack } from "../lib/err.ts";
import * as Chat from "../core/chat/chat.ts";

const PID = config.DIR + "/server.pid";

// the skills a turn leaves out: none
const NONE: ReadonlySet<string> = new Set();

const TOOLS: ToolDef[] = [...Search.TOOLS, TODO, SUBMON_TODO, ...Timers.MON_TIMERS, Chat.MESSAGE, Script.MESSAGE, Pins.PIN, SubmonTool.TOOL, Chat.NOTIFY, Holders.LIMITS, TeamAdmin.SETTINGS, TeamAdmin.MONS, ...DEVICE_TOOLS, SubmonTool.MESSAGE, SubmonTool.LEAD_TOOL, ...Timers.LEAD_TIMERS];

const ROUTES: Http.Route[] = [...Chat.ROUTES, ...TeamAdmin.ROUTES, Todo.ROUTE, TeamAdmin.Settings.ROUTE, Team.ROUTE, Pins.ROUTE, Submons.ROUTE, Tokens.ROUTE, SignIns.ROUTE, Script.ROUTE];

export async function serve(port: number): Promise<void> {
  Reap.start();
  await Lock.lock();
  fs.writeFileSync(PID, String(process.pid));
  Owner.open();
  const hello = Team.open();
  Push.keys();
  const tools = Tools.serve({
    note       : (text) => Chat.note(Chat.first(), text),
    change     : () => {
      Chat.chats.forEach((chat) => Chat.change(chat));
      Chat.team_soon();
    },
    off        : () => config.MCP_OFF,
    task_index : Submons.asks,
    taken      : Submons.report,
  }, TOOLS);
  Todo.watch((id) => {
    const chat = Chat.chats.get(id);
    if (chat !== undefined) {
      Chat.change(chat);
    }
  });
  Chat.boot(tools, hello, {
    parts  : [(c) => Pins.block(c.id, true), (c) => Tools.devices(c.tools, c.id, c.mem.dir, null), (c) => Tools.skills(c.tools, NONE), (c) => Tools.at_work(c.tools, c.id, Capacity.said(Capacity.now(c.id))), (c) => Todo.block(c.id)],
    todo   : Todo.items,
    submons: (mon) => Submon.list(mon).map(Submons.row),
    owed   : Timers.owed,
    ran    : Timers.ran,
    drops  : [Pins.drop, Todo.drop],
  });
  Submons.boot(tools, async (w) => {
    const chat = Chat.chats.get(w.mon);
    return chat !== undefined && (await Chat.wake(chat, w)).error === undefined;
  }, () => Chat.team_soon());
  Cleanup.start();
  SubmonTool.boot(tools, async (mon) => {
    const chat = Chat.chats.get(mon);
    if (chat === undefined) {
      return "No mon " + mon + ".";
    }
    const why = await Memory.settle(chat.mem, chat.mem.count, chat.turn.halt.signal);
    return why ?? Memory.view(chat.mem, chat.mem.count, Memory.fitted(chat.mem));
  }, (mon) => Chat.chats.get(mon)?.pick ?? null);
  TeamAdmin.Settings.watch();
  Pins.sweeping();
  process.on("unhandledRejection", unowned);
  Http.serve(port, tools, ROUTES, Chat.LINKS);
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
    process.on(sig, () => process.exit(0));
  }
  process.on("exit", () => {
    fs.rmSync(PID, { force: true });
    SignIns.end_all();
    Chat.end();
  });
  console.log("monhive: serving on port " + port + " (127.0.0.1), data in " + config.DIR);
  Service.ready("serve");
  for (const note of [config.MCP_ENV_NOTE, config.MCP_FILE_STARTUP_NOTE]) {
    if (note !== null) {
      console.error("monhive: " + note);
    }
  }
}

function unowned(err: unknown): void {
  console.error("monhive: a failure no one owned: " + err_stack(err));
}
