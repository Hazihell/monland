The process runs from when Monland starts until the addon is turned off, and is started again if it ends.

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
- `usage()`: what each mon and submon that runs something uses of the server's computer now, as a list, in no order, of `{ mon, submon?, name, mon_name, cpu, memory, commands }`. name: its own, mon_name: its mon's, the same for a mon. cpu: from 0 to 1, of the whole computer, since the look before, a moment ago for the first; memory: in bytes, and what a program and the processes it forked share counts in each of them, so it can read high. All it runs on that computer counts, its commands too, and a mon's leaves out its submons, which have their own. commands: the commands of its own that have run for over 2 seconds, each `{ name, cpu, memory }`, name in plain words or the start of the command; their output is for the user alone. What the mons share, as the browser, is no one's. null: the computer can't tell, as Windows and macOS. Monland measures only when asked, at most once a second, so ask only while someone looks.
- `notice(text)`: a line for the user under the addon's name in Settings, such as what is missing on their computer; null takes it away.
- `begin` runs once Monland has said the settings, and calls come when it is done, so don't wait in it for anything slow: in dev it has 10 seconds. `changed`: the settings, the saved secrets or `user` changed. `end(why)`: "off", "update" (a reload in dev too) or "remove"; it has 5 seconds.
- An error nothing catches ends the process, and it is in the log.
- The working directory is the addon's own folder for files, kept through updates and gone when it is removed: `Bun.write("state.json", …)`. What is large or changes all the time goes in `nobackup/` in it, which Monland's update leaves out of its backup. Read the addon's own files by `import.meta.dir`.
- One process runs at a time, but it can be killed at any moment: write a file under another name, then rename it.
