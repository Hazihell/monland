import { expect, test } from "bun:test";
import { TurnCalls } from "../../core/chat/chat.ts";

test("messages taken at once by a run at rest, and one that comes as the first is logged, are each in every queue it saves until it is logged", async () => {
  const saves: Array<{ queue: string[]; logged: string[] }> = [];
  const logged: string[] = [];
  let write = (_: unknown) => {};
  const written = new Promise<unknown>((ok) => (write = ok));
  const over = Promise.withResolvers<unknown>();
  const save = (r: TurnCalls<string, string>) => void saves.push({ queue: TurnCalls.unlogged(r), logged: [...logged] });
  const run = TurnCalls.make<string, string>("r", {
    begin  : () => {},
    failed : () => {},
    ending : () => {},
    finish : over.resolve,
    parked : () => false,
    log    : async (_, q) => {
      await written;
      logged.push(q);
      return q;
    },
    save,
    queued : save,
    again  : () => false,
    pick   : () => ({}) as never,
    ask    : () => null,
    asker  : () => () => ({}) as never,
    ended  : () => false,
    on     : () => {},
    change : () => {},
  });
  TurnCalls.take_all(run, ["a", "b", "c"]);
  void TurnCalls.take(run, "d");
  write(null);
  await over.promise;

  expect(logged).toEqual(["a", "b", "c", "d"]);
  expect(saves.map(({ queue, logged }) => [...logged, ...queue])).toEqual([["a", "b", "c"], ["a", "b", "c", "d"], ["a", "b", "c", "d"]]);
});
