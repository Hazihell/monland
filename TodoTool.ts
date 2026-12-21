import { INPUT, SUB_INPUT, Todo } from "./Todo.ts";
import { tool_def } from "./Tools.ts";

// sub: a submon's
function info(sub: boolean): string {
  return "Your todo list, kept across turns, summaries and server restarts, and shown to the user, who may tick, add and edit items too. Keep it for work of several steps or topics, and for what the user leaves for later: add items as they come up, set the one you work on doing and each done once it is, so it always shows where things stand. " + (sub ? "Its open and doing items" : "Set an item waiting for what needs the user (an answer, a decision, an approval): it is listed for them with every mon's waiting items on one screen. Its text says what you need from them, with the full link when there is one; its note, if you want one, holds proof, options or longer context (markdown, at most 2000 characters; \"\": none), and only show gives it back. It may carry options, up to 4 short answers (one line, at most 80 characters each) the user can pick with a tap; they go once it stops waiting. Waiting is only a label and never blocks you: go on with other work. A message of the user's that links the item (/m/<your id>/todo#<id>) is about it; the item stays waiting until you set it open, doing or done once you acted on the answer. Its open, doing and waiting items") + " are put in your context as you work, outside any summary; done ones only the user sees. show: the list as it is now, the user's changes too. add: items, each with its text and, to group it by, a topic. update: items by id, only the fields given change (topic \"\": none). move: the item id to position to (1: the top). remove: items by ids. Each answers with the whole list.";
}

export const TODO = tool_def({ name: "todo", info: info(false), input: INPUT, who: ["mon"], run: (args, call) => Todo.tool(call.who, args) });

export const SUBMON_TODO = tool_def({ name: "todo", info: info(true), input: SUB_INPUT, who: ["submon"], run: (args, call) => Todo.tool(call.by.id, args) });
