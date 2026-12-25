A tool that always uses a password, spends money or sends something says so in `extension.json` (`asks`, topic manifest). Where that depends, or an "always" for a scope makes sense, ask in the code:

```ts
import { ask, read, save, saved, start, type Call } from "./monland.ts";

start({
  tools: {
    post: async ({ site, text }: { site: string; text: string }, call: Call) => {
      await ask(call, { for: "send", text: "Post to " + site + "? " + text, scope: site });
      const token = await read(call, "token of " + site, "To post there.");
      const res = await fetch("https://" + site + "/posts", { method: "POST", headers: { authorization: "Bearer " + token }, body: text });
      return { text: "It answered " + res.status + ".", fail: !res.ok };
    },
  },
});
```

- `ask` throws unless the user says yes, so what comes after it runs only on a yes. for: "password", "money" or "send"; scope: what an "always" would hold for, such as a site. The call's time stands still meanwhile.
- `save(name, value)` keeps a secret, encrypted, and `read` gives it back once the user agrees. For one the extension uses on its own, `save(name, value, false)`: read back without asking. Keep passwords guarded. `read` throws if there is none: `saved` has the names of those kept. `forget(name)`.
- Get a secret from the user with a `secret` setting, or a `secret` field on a card; never in the chat, where the mon reads it.
- Never put one in a tool's answer, a card or a program's arguments. Monland masks in the log those it knows.
