`start` takes a function for each tool in `extension.json`, by its name. It returns the answer's text; what it throws fails the call, with the error's message.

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
- Return `{ text, fail, imgs }` for more than text. imgs: `[{ type: "image/png", data }]`, data in base64. Keep the text short; past 30,000 characters its middle is cut.
- `call.stop` is aborted when the user stops the call or its time is up. `call.mon`, `call.submon`: who called. `call.folders`: the mon's own on this computer, its scratch folder, which its submons share, and the files of its chat.
- `settings.<key>` is always the newest value; null for one with no value. `user` has the user's `languages`, the best first, and time `zone`.
- Calls run at once, so keep each call's state in its own function.
- `console.log` and `console.error` write to the extension's log.
