The process runs from when Monland starts until the extension is turned off, and is started again if it ends.

```ts
import { notice, settings, start, tell } from "./monland.ts";

async function look(): Promise<void> {
  const free = (await Bun.$`df --output=avail / | tail -1`.text()).trim();
  if (Number(free) < 5e6) {
    await tell({ mon: String(settings.mon) }, "The disk has only " + free + " KB left.");
  }
}

start({
  begin: () => {
    notice(settings.mon === null ? "Say which mon to tell, in its settings." : null);
    setInterval(() => void look(), 3600e3);
  },
});
```

- `tell(to, text)` is a message to a mon, which starts its turn, so only for what needs one: at most 30 an hour, and it throws past that. to: a call, or `{ mon, submon }`, ids a call has.
- `notice(text)`: a line for the user under the extension's name in Settings, such as what is missing on their computer; null takes it away.
- `begin` runs once Monland has said the settings, and calls come when it is done, so don't wait in it for anything slow: in dev it has 10 seconds. `changed`: the settings, the saved secrets or `user` changed. `end(why)`: "off", "update" (a reload in dev too) or "remove"; it has 5 seconds.
- An error nothing catches ends the process, and it is in the log.
- The working directory is the extension's own folder for files, kept through updates and gone when it is removed: `Bun.write("state.json", …)`. What is large or changes all the time goes in `nobackup/` in it, which Monland's update leaves out of its backup. Read the extension's own files by `import.meta.dir`.
- One process runs at a time, but it can be killed at any moment: write a file under another name, then rename it.
