import * as fs from "node:fs";
import { Capacity, Cleanup, Submon, Submons, SubmonTool } from "../features/submons/submons.ts";
import { Memory } from "../core/memory/memory.ts";
import { Extensions } from "../core/extensions/extensions.ts";
import { Owner } from "../core/auth/auth.ts";
import { Push } from "../core/push/push.ts";
import { Reap } from "./reap.ts";
import * as TeamAdmin from "../features/team-admin/team-admin.ts";
import { SignIns } from "../features/sign-ins/sign-ins.ts";
import { Team } from "../core/team/team.ts";
import { Holders } from "../core/holders/holders.ts";
import { Models } from "../core/model/model.ts";
import * as Lock from "./lock.ts";
import * as Service from "../core/service/service.ts";
import * as Pins from "../features/pins/pins.ts";
import { SUBMON_TODO, Todo, TODO } from "../features/todo/todo.ts";
import { DEVICE_TOOLS, Tools, type ToolDef } from "../core/tools/tools.ts";
import * as Timers from "../features/timers/timers.ts";
import { Search } from "../features/search/search.ts";
import { NOTIFY } from "../features/notify/notify.ts";
import { Scripts, Tokens } from "../features/scripts/scripts.ts";
import * as Http from "../core/http/http.ts";
import * as config from "../core/config/config.ts";
import { err_stack } from "../lib/err.ts";
import * as Chat from "../core/chat/chat.ts";
import { DATA_DIR } from "../lib/env.ts";

const PID = DATA_DIR + "/server.pid";

const TOOLS: ToolDef[] = [...Search.TOOLS, TODO, SUBMON_TODO, ...Timers.MON_TIMERS, Chat.MESSAGE, Scripts.MESSAGE, Pins.PIN, SubmonTool.TOOL, NOTIFY, Holders.LIMITS, TeamAdmin.SETTINGS, TeamAdmin.MONS, Extensions.TOOL, ...DEVICE_TOOLS, SubmonTool.MESSAGE, SubmonTool.LEAD_TOOL, ...Timers.LEAD_TIMERS];

const ROUTES: Http.Route[] = [...Chat.ROUTES, ...TeamAdmin.ROUTES, Todo.ROUTE, TeamAdmin.Settings.ROUTE, TeamAdmin.Settings.MODELS, Pins.ROUTE, ...Submons.ROUTES, ...Tokens.ROUTES, ...SignIns.ROUTES, Scripts.ROUTE, ...Extensions.ROUTES];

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
      Chat.change_all();
      Chat.team_soon();
    },
    off        : () => config.section("mcp").off,
    task_index : Submon.task_index,
    taken      : Submons.report,
  }, TOOLS);
  Todo.watch((id) => {
    const chat = Chat.get(id);
    if (chat !== undefined) {
      Chat.change(chat);
    }
  });
  await Extensions.boot(tools, port);
  Chat.boot(tools, hello, {
    parts  : [(c) => Pins.block(c.id, true), (c) => Tools.devices(c.tools, c.id, c.mem.dir, null), (c) => Tools.skills(c.tools, new Set()), (c) => Tools.at_work(c.tools, c.id, Capacity.said(Capacity.now(c.id))), (c) => Todo.block(c.id)],
    todo   : Todo.items,
    submons: (mon) => Submon.list(mon).map(Submons.row),
    owed   : Timers.owed,
    ran    : Timers.ran,
    drops  : [Pins.drop, Todo.drop],
  });
  Submons.boot(tools, async (w) => {
    const chat = Chat.get(w.mon);
    return chat !== undefined && (await Chat.wake(chat, w)).error === undefined;
  }, () => Chat.team_soon());
  Cleanup.start();
  SubmonTool.boot(tools, async (mon) => {
    const chat = Chat.get(mon);
    if (chat === undefined) {
      return "No mon " + mon + ".";
    }
    const why = await Memory.settle(chat.mem, chat.mem.count, chat.turn.halt.signal);
    return why ?? Memory.view(chat.mem, chat.mem.count, Memory.fitted(chat.mem));
  }, (mon) => Chat.get(mon)?.pick ?? null);
  TeamAdmin.Settings.watch();
  Models.start(Chat.offer_all);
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
  console.log("monland: serving on port " + port + " (127.0.0.1), data in " + DATA_DIR);
  Service.ready("serve");
  for (const note of [config.section("mcp").notes.env, config.section("mcp").notes.file]) {
    if (note !== null) {
      console.error("monland: " + note);
    }
  }
}

function unowned(err: unknown): void {
  console.error("monland: a failure no one owned: " + err_stack(err));
}
