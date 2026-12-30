A say in each submon that starts, for an addon that keeps what submons are for: it asks for a field in the submon tool, takes or refuses each start, and is told when the submons it took start and end. Experimental: it may still change.

`addon.json`:

```json
{
  "starts": {
    "info": "What this submon is for.",
    "input": { "type": "object", "properties": { "trip": { "type": "string", "description": "A trip's name." } }, "required": ["trip"] },
    "required": true
  }
}
```

The submon tool then has a field in each submon to start, named as your addon's id, with this `info` and `input`, for a mon and for a submon that leads others. required: true when each start needs it. Every mon has it in its context on every turn: keep it short. It is gone while your addon is off. An addon whose id is a field the submon tool has already, such as `repo`, can't have `starts`.

```ts
import { runs, start, type Run } from "./monland.ts";

const FILE = "trips.json";
type Trips = { seen: number; trips: Record<string, string[]> };
const all: Trips = await Bun.file(FILE).exists() ? await Bun.file(FILE).json() : { seen: 0, trips: { alps: [], coast: [] } };

async function ran({ submon, key, run, status, at }: Run): Promise<void> {
  const said = submon + " run " + run + ": " + status + " at " + at;
  if (!all.trips[key].includes(said)) {
    all.trips[key].push(said);
  }
  all.seen = Math.max(all.seen, at);
  await Bun.write(FILE, JSON.stringify(all));
}

start({
  tools: {
    trips: () => JSON.stringify(all.trips),
  },
  begin: () => void runs(all.seen).then(async (missed) => {
    for (const run of missed) await ran(run);
  }),
  link: (starts) => {
    const lost = starts.find((s) => !Object.hasOwn(all.trips, String(s.given?.trip)));
    return lost !== undefined ? { no: "Nothing started: " + lost.name + " needs the trip it is for, one of " + Object.keys(all.trips).join(", ") + "." } : starts.map((s) => ({ key: String(s.given?.trip), label: "Trip: " + s.given?.trip, text: "You work on the trip " + s.given?.trip + "." }));
  },
  run: ran,
});
```

- `link(starts, { mon, by })` comes once for a call of the submon tool, before anything starts, with each submon that has your field, or with `required` all of them. by: the submon that starts them, null for the mon. A script may leave the field out: such a start doesn't come to you. Give a link for each, in their order, or `{ no }` for them all: nothing of that call starts then, and the mon reads your words as they are. So say that nothing started, and what to do instead.
- A link has a key, by which you know it, up to 64 letters, digits, dashes and underscores, and a label, the short text Monland shows for it, on its page, in Running and in the lists of submons; mark: up to 12 characters that stand grey after it, such as "#3". Where your `labels` (topic app) answers for `/<key>`, it shows that, so it follows a change. Several submons may have the same. text: what the submon is told, as `put`'s text, from its first run on. A submon keeps its link through restarts and once it is archived. On its page Monland shows the label where you draw nothing yourself (the place `submon`), and it opens `/<key>` of your page if you have one.
- You never hold up a start for long. All addons together have 5 seconds. If you say nothing by then, throw, or your program is down, the submon starts without you and you are asked again later, for it alone, with `again: true`. It runs already then, so `{ no }` only leaves it without a link. The same start may come to you twice: give it the same link. One you gave a link may never start, as when another addon refused the call: count it from its first `run`.
- `run(run)` comes as a submon with a link of yours starts and ends a run: when it is first started, and each time a message starts it again. One resumed after it failed or was stopped goes on as the same run, running again with a later `at`. status: running, done, failed or stopped; at: when, in ms since 1970; branch: the one it works on, if it has one; result: its last reply, why: why it failed or was stopped, both cut to 2000 characters. The same one may come twice.
- `runs(since)`: each start and end since then, the archived submons' too. Ask as you start, for what you missed while you were off or down.
