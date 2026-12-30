What your program puts in Monland for a mon or a submon, and Monland keeps: a state for its places in the app to draw, lines in the user's "Waiting on you", what is worked on, and a text the mon is told. Experimental: it may still change.

```ts
import { mons, put, start, type Call, type To } from "./monland.ts";

type Bird = { id: number; name: string; kept: boolean };

const FILE = "birds.json";
const BIRDS: Record<string, Bird[]> = await Bun.file(FILE).exists() ? await Bun.file(FILE).json() : {};
let writing = Promise.resolve(0);

async function change(to: To, now: Bird[]): Promise<void> {
  BIRDS[to.submon ?? to.mon] = now;
  writing = writing.then(() => Bun.write(FILE, JSON.stringify(BIRDS)));
  await writing;
  const fresh = now.filter((b) => !b.kept);
  await put(to, {
    state: now,
    text: now.length === 0 ? "" : "Birds logged: " + now.map((b) => b.name).join(", "),
    ...(to.submon === undefined ? { waits: fresh.map((b) => ({ key: String(b.id), text: "Keep the " + b.name + "?", needs: "Waiting for your yes", path: "/" + b.id, done: "keep" })) } : {}),
  });
}

start({
  tools: {
    log: async ({ name }: { name: string }, call: Call) => {
      const was = BIRDS[call.submon ?? call.mon] ?? [];
      const id = was.length + 1;
      await change(call, [...was, { id, name, kept: false }]);
      return call.submon !== undefined ? "Logged." : "Logged. A line with only [" + name + "](/m/" + call.mon + "/birds/" + id + ") shows it in the chat.";
    },
    keep: async ({ key }: { key: string }, call: Call) => {
      const was = BIRDS[call.mon] ?? [];
      const bird = was.find((b) => String(b.id) === key && !b.kept);
      if (bird === undefined) {
        throw new Error("No bird " + key + " waits to be kept.");
      }
      await change(call, was.map((b) => (b === bird ? { ...b, kept: true } : b)));
      return { text: "Kept.", say: "I kept the " + bird.name + "." };
    },
  },
  mons: () => {
    const here = new Set(mons.flatMap((m) => [m.id, ...m.submons.map((s) => s.id)]));
    Object.keys(BIRDS).filter((id) => !here.has(id)).forEach((id) => delete BIRDS[id]);
  },
});
```

Its `addon.json` has the tool `log`, and an `app` with the places `page` and `card`, the address `birds`, and the call `keep` with `"press": true` (topic app).

`put(to, { state, waits, works, text })`: to: a call, or `{ mon, submon }`. What is left out stays as it was; null, `[]` or "" takes it away. Monland keeps it while your program is down and through restarts, hides it while the addon is off, and drops it when the addon, the mon or the submon is removed. It is a copy for show: keep your own data in your folder (topic background), and put again after a change.

- state: any JSON, up to 320 KB, given to your places as `state`. It is sent whole to the browser at each change, so leave out what a list doesn't show, and get that with a call.
- text: what the mon is told in each of its turns, a submon at the start of each run and after its context was compacted. Up to 64 KB, but each word is paid for in each turn: a few lines. Put only what the mon has to know, the same words for the same thing: no time, no count that changes by itself. It stands last, so what changes in it leaves the rest of the mon's context cached.
- waits: what waits on the user, for a mon, not a submon, up to 200, each `{ key, text, … }`. The key says which one it is. They stand in the app's own "Waiting on you" and count there and beside the mon's name, with no notification. text and note are markdown.
  - mark: up to 12 characters that stand small and grey after the text, such as the item's number, "#3".
  - asks: the question itself, up to 500 characters, on a line of its own under the text, when the text names what it is about. The mon is told both with the answer. A check has none.
  - since: from when, in ms since 1970; by itself, when the key was first put.
  - note: more, up to 10,000 characters, read when the user opens it.
  - needs: what is asked of the user, as a line that stands out: "Waiting for your yes". It is for what is approved or done on your page: with it, or with `open`, the wait takes no answer.
  - about: a line that doesn't, such as "2 of 5 kept".
  - path: a path of your page. A tap on the text opens it, and it gives the wait Add to chat.
  - open: what a button that opens it too says, such as "Read and approve".
  - name: what stands before the text in the link Add to chat makes, such as "Bird 3".
  - options: up to 4 ready answers. With or without them the user can write their own. They mark their answers, and one Send brings the mon all of them in one message, each under the text of its wait and the link to its path. The wait then says when it was sent, and stays until you put the waits without it, or with other words, which asks anew.
  - done: an app call of yours, for a Done button. It gets `{ key, text, asks, note }`, the words the page had, and counts as the user's press. It isn't run once you put others; compare them yourself too, as yours may have changed since you last put. Put the waits again without it: the page shows it crossed out until the user leaves. Else it stays, to be pressed again. Leave it out for what should be read on your page first.
  - answered: an app call of yours that gets each answer to this wait before the mon is told, as `{ key, text, request }`. Fail it, and the mon isn't told: the user sees "Not sent", with your words, up to 500 characters, and can send it again. So do an answer you don't take within 5 seconds and one that comes while your program is down. If you took the wait away before you were late or ended, the answer counts as taken. The same request may come more than once: do it once, and answer each time.
  - check: true for something to look at that holds nothing up. It is drawn with Done, which is `done`, and Not right, which asks the user why and goes out with their other answers through `answered`, the text their reason. So it needs both calls, and has no options, needs or open. Its note stands under its text, all of it. Checks are counted apart, as "3 to check".
  - undone: of a check: an app call of yours that takes a Done back, with `{ key }`, for the Put back the user has beside it until they leave the page. Put the check again. Without it there is no Put back.
  - look: of a check: `{ name, url }`, a link to where it can be seen: a web address, or a page of the app's, such as "/m/…".
- works: what the mon works on, up to 200, each `{ key, text, mark, path, by }`, shown for all mons at once in "Waiting on you", under Doing. A tap opens path, of your page. by: who is on it, each `{ text, submon, at }`: text what it does, such as "Review"; submon its id, whose face stands before it; at: since when, in ms since 1970, or with failed: true when it failed. With none it says that nothing runs.

`mons` is each mon, as `{ id, name, archived, submons: [{ id, name, runs }] }`, the submons archived left out. `start`'s `mons` runs once at the start, and each time a mon or a submon comes, goes, gets another name, or starts or ends its work; of two changes within a moment only the last is told. Drop what you keep for one that is gone from it.
