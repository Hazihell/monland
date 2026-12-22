import { expect, test } from "bun:test";
import { TurnCalls } from "../../core/chat/chat.ts";

test("messages taken at once by a run at rest are each in every queue it saves until it is logged", async () => {
  const saves: Array<{ queue: string[]; logged: string[] }> = [];
  const logged: string[] = [];
  let write = (_: unknown) => {};
  const written = new Promise<unknown>((ok) => (write = ok));
  const over = Promise.withResolvers<unknown>();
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
    queued : (r) => saves.push({ queue: r.queue.map((x) => x.q), logged: [...logged] }),
    again  : () => false,
    pick   : () => ({}) as never,
    ask    : () => null,
    asker  : () => () => ({}) as never,
    ended  : () => false,
    on     : () => {},
    change : () => {},
  });
  TurnCalls.take_all(run, ["a", "b", "c"]);
  write(null);
  await over.promise;

  expect(logged).toEqual(["a", "b", "c"]);
  for (const save of saves) {
    expect(["a", "b", "c"].filter((q) => !save.logged.includes(q) && !save.queue.includes(q))).toEqual([]);
  }
});
