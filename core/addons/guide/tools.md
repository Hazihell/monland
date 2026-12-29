`start` takes a function for each tool, command and app call in `addon.json`, by its name. It returns the answer's text; what it throws fails the call, with the error's message.

```ts
import { settings, start, type Call } from "./monland.ts";

start({
  tools: {
    greet: ({ who }: { who: string }) => settings.word + ", " + who + "!",
    page: async ({ url }: { url: string }, call: Call) => {
      const res = await fetch(url, { signal: call.stop });
      return { text: (await res.text()).slice(0, 5000), fail: !res.ok };
    },
  },
});
```

- Give the input its type: Monland has checked it by the tool's schema.
- Return `{ text, fail, imgs }` for more than text, and `say` from an app call for the user's press (topic app). imgs: `[{ type: "image/png", data }]`, data in base64. Keep the text short; past 30,000 characters its middle is cut.
- `call.stop` is aborted when the user stops the call or its time is up. `call.mon`, `call.submon`: who called. `call.folders`: the mon's own on this computer, its scratch folder, which its submons share, and the files of its chat.
- `file(link)`: where the file of a `/media/` link is on this computer, any mon's; null if there is none. Read it, don't change it. Experimental.
- A command (topic manifest) has its function in `tools` too. The script that calls it gets the text whole, so give JSON if there is more than one thing in it. It says how long it waits, 60 s if not and 300 s at most, and `call.stop` is aborted then. `{ text, fail: true, exit }`: exit, from 10 to 99, is what `monland addon` exits with, to tell one failure from another (else 1; 2 is a wrong call, 3 the time limit, 4 no server). Try one from a run timer of yours.
- `settings.<key>` is always the newest value; null for one with no value. `user` has the user's `languages`, the best first, and time `zone`.
- Calls run at once, so keep each call's state in its own function.
- `console.log` and `console.error` write to the addon's log.
