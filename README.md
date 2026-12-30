<img width="1266" height="663" alt="monland-screenshot" src="https://github.com/user-attachments/assets/35b5c75d-cae8-4892-8a49-30f25cf53880" />

Monland gives you mons: AI agents, each with one chat that never ends. There is no "new chat" button: you talk to the same mon for days, weeks, years, and it remembers. It started from [Victor Taelin's UniiChat](https://github.com/VictorTaelin/uniichat) by way of [arteeh's Ki](https://github.com/arteeh/ki).

Features
--------

- **One chat, forever.** Forget about sessions or context engineering. Just talk to your mon, from any device.
- **A memory system that keeps everything.** Messages are summarized into a tree that the mon sees every turn: recent messages in detail, older ones more broadly. It can zoom into any line, down to the original message.
- **All your computers.** Run `monland device` on a machine and the mon can run commands and edit files there. A command goes on while Monland restarts or updates.
- **Claude and ChatGPT plans** as vendors (`claude-sub`, `openai-sub`) beside API keys; profiles that fall back to the next model when one is out; auto-resume after hitting usage limits.
- **A team of mons** so each one can have specific knowledge.
- **Submons** to delegate grunt work while the mon keeps the big picture.
- **Scheduling tools** to give your mon future or repeating tasks, or to run a script on a device on a schedule that calls a model only when it needs to.
- **Memory tree viewer** to browse what your mon knows.
- **Web search and page reading** by each vendor's own hosted tools: give the mon a link and it reads the page (on `claude-sub`, search only).
- **Image and video viewing tools** to let the mon see images and video files.
- **Images, video, audio and HTML pages inline** for the mon to show you things, or for you to show the mon.
- **Conversation mode** for when you want a short continuous back-and-forth without the mon forgetting anything you said (shout out to /grill-me!).
- **MCP servers** per device. Ask your mon to set them up on your preferred device.
- **Skills** read from the ~/.agents/skills folder: type `/` to pick one for the mon to use; one with `disable-model-invocation: true` is yours to call only.
- **An installable web app (PWA)** on phones and desktops: icons, an offline shell that opens on your chats as you last saw them, Web Push for replies, a nav bar that shows on Android; the composer stays above a phone's keyboard.
- **Don't start from scratch.** Import past conversations from Claude Code or Codex into a mon's memory tree, from its settings.

Install
-------

Linux, macOS or WSL:

`curl -fsSL https://github.com/Hazihell/monland/releases/latest/download/install.sh | sh`

Windows (PowerShell, no admin needed):

`irm https://github.com/Hazihell/monland/releases/latest/download/install.ps1 | iex`

Either way you get one `monland` program (in `~/.local/bin`, or `%LOCALAPPDATA%\Programs\monland` on Windows). `monland update` checks the Agent SDK for news and where it touches what Monland relies on; `monland update apply` bumps it in a worktree of your clone, tests it, installs it and restarts the background services on it; `monland update rollback` puts the previous program back (`monland update help`).

Set up
------

1. **Start the server** on the computer (preferably one that's reachable and on 24/7) that keeps your chat: `monland serve -d`. It runs in the background from then on, at http://127.0.0.1:8788, with its data in `~/.monland` (or `$MONLAND_DIR`). See the Q&A if you want to set up a client on another device right away.
2. **Sign in.** Open the server's address in your browser and type the code that `monland serve login` prints on that computer. From then on that browser lets the next ones in: point a signed-in phone's camera at the square code a new screen shows and tap the same digits, or type them in Settings → Add a device. The one that says yes needs an https address, or to be on the server's own computer.
3. **Pick a model.** In the web app, open Settings (the gear above your mons): add API keys. To use your Claude or ChatGPT plan instead, run `monland serve claude login` or `monland serve chatgpt login` on the server's computer, then pick `claude-sub` or `openai-sub`. A Claude plan runs on Claude Code, which needs `claude` on the server's PATH (or its path as `claude` in `config.json`), with its sign-in and settings in `~/.claude` (already signed in there? nothing to do). A ChatGPT plan's models are the ones Codex lists, which needs `codex` there the same way. Another Claude plan signs in with `monland serve claude login --account NAME`, keeps the same settings, and a mon takes it in its settings. When a Claude sign-in ends, Sign in, in Settings or in the chat, signs it in again from your browser.
4. **Add your computers.** On each one Monland may work on: `monland device -d https://your-server`. Monland works in `~/.monland/work` there. Want it working on the server's computer too? Run a device there as well.

**In the background**, `-d` runs the server or a device as a service as your user (systemd on Linux, a Scheduled Task on Windows, a LaunchAgent on macOS): it starts at login and comes back whenever it ends, till you stop it. `monland serve stop` / `monland device stop` removes it, `logs -f` follows its output. On Linux, `loginctl enable-linger` keeps it running while you're logged out. On Windows, `sudo monland device -d` offers to run it as administrator, so Monland can control apps that run as admin; then `sudo monland device stop` removes it.

Use
---

- **Web UI:** open the server's address. Install it as an app from your browser to get notifications when Monland replies.
- **Mons:** **+** in the chat list makes another mon, with its own chat, memory and editable system prompt; its settings keep the prompt's earlier versions, to revert to.
- **Instructions for all mons:** in Settings, one text that every mon's system prompt carries from its next turn, with its earlier versions to revert to; submons don't get it.
- **Overview:** turn it on in a mon's settings and each turn it sees the newest lines of every other mon's memory, so it knows where they are at.
- **Submons:** a mon's submons run on their own through restarts and updates, each in a folder of its own or a worktree of a repo, on any model you offer (a ChatGPT plan's runs on Codex, which needs `codex` on the server's PATH outside a checkout); their pages show what they do; they ask no one, and say in their result what they couldn't settle. The mon decides how many to start from the server's free cores and memory and what its running submons use, which it is told, and can have a repo's new worktrees set up first (`.worktreeinclude`'s files copied, then a command such as `bun install`). For work that outlasts one run, a mon can start a submon as a lead: it starts submons of its own (which start none), each one's result starting its next run, and schedules timers for itself; the app shows its submons under it, and stopping it stops them. A done submon whose work is pushed is archived after a few idle days, and a clean, pushed worktree left in a mon's scratch folder is removed after two weeks (both in Settings); what can't go safely is listed once in **Waiting on you**, each submon asking Archive or Keep. Ignored files tools make again (`node_modules` beside a `package.json`, `.venv`, `vendor`) don't keep a submon; list others with `git config --add monland.rebuildable PATH` in the repo.
- **Todo lists:** each mon and submon keeps one, whose open items stay in its context even after it is summarized. A mon's opens from its face on a phone and sits beside its chat on a wide screen; a submon's is on its page. You can tick, add and edit items there too. Done ones go to its **History**, which has no limit and can be searched. What a mon asks you is answered there or in **Waiting on you**: mark or write as many answers as you like, and one Send brings each mon its own. Before a new feature a mon writes you a spec there and waits for your yes. When it does, and which parts a spec has, is yours to set in Settings → Addons → Todo, or tell a mon. Turn it off in Settings → Addons: the lists stay for when it is on again.
- **Scripts:** a token made in Settings → Scripts (or with `monland token create --mon <mon>` on the server's computer) lets a script act as that mon: `monland message`, `monland notify`, `monland submon start --parts bare --wait --task -` and `monland addon browser fetch --url <url> --script @prices.js`, which reads a web page with the browser's sign-ins and no model and prints JSON, with `MONLAND_TOKEN` and `MONLAND_URL` set. A mon's run timers (its schedule tool with `action: run`) run a command on a device with such a token of their own, and wake no one unless the script does.
- **Browser:** a mon uses the web in a Brave, Chrome, Edge or Chromium of the server's computer, with sign-ins of its own. When a page needs you (a sign-in, a code, a captcha), you do that part live in the chat (on a phone, **Open** brings up the part that needs you, and its full-screen button the whole page), and can save the password there for next time. Turn it off in Settings → Addons.
- **Secrets:** to give a mon a password, key or token of one line, tell it you want to send one: a card opens in the chat where you type it. It is saved to a private file on the server's computer for 24 hours, and the mon gets the file's path, not the value. A mon can also ask for one. Turn it off in Settings → Addons.
- **This PC:** on the home screen and in each mon's menu. It has a row for each mon with something at work, the heaviest first, which opens to its submons and commands, each with what it uses and a Stop, and a command's output as it comes, under how hot and how busy the server's computer is and who uses it. Only what went wrong is open by itself. A mon's Running has its own, already open. What ended today is one row that opens by who ran it, and a field there finds any command still kept by words in its name or text. A command goes on while Monland restarts or updates; what it leaves running as it ends stays in the list, with a Stop; one that ended is kept 14 days, and all of them up to 1 GB (both in Settings). Heavy work can wait in line till the memory it needs is free; Start now on its page starts it at once. On Linux with systemd, commands and submons together leave 2 GB of the memory (on a small computer a quarter) to Monland and the rest: past that they slow down, or end where there is no swap. A server that a mon sets to stay on starts again after a restart of the computer, until it's stopped. This PC measures only while you look. "Started outside Monland" lists the services, timers, cron lines and containers that came or changed since Monland did and that no command of theirs owns, each with a Stop; one you say is yours goes from the list. A mon's command that starts something with `systemd-run`, `crontab`, `at` or `batch` is refused.
- **Addons:** ask your mon for one: it runs in your Monland while the mon writes it, and stays in a folder of yours or in a GitHub repo. Or install one from its git URL in Settings → Addons, where you also set, update, turn off and remove it. One can add tools, cards in the chat, a row in each mon's menu with a page of its own, settings and work in the background; it runs on the server's computer and in the app with your access, so install only what you trust. A tool that uses a password, spends money or sends something asks you first, in the chat and under Waiting on you.
- **Conversation mode:** the mode menu left of the model picker. From then on, your and the mon's messages stay word for word in its context, for a real back-and-forth. It costs more per turn and turns itself off when the model's context window fills up.
- `monland help` lists every command.

From source (Bun): `bun install`, `bun run ui`, `bun ops/cli.ts <command>`, `bun run build` for a single `monland` program.

Uninstall
---------

Back up `~/.monland` first if you may want your chat back (the secrets addons keep open only on this computer, where the system's keyring has their key). Run `monland device stop` and `monland serve stop` where you used `-d`, then:

- **Linux, macOS:** `rm ~/.local/bin/monland` and `rm -rf ~/.monland ~/.config/monland`.
- **Windows:** `Remove-Item -Recurse -Force "$env:LOCALAPPDATA\Programs\monland", "$HOME\.monland", "$HOME\.config\monland"`, and take `%LOCALAPPDATA%\Programs\monland` out of your user Path.

Q&A
---

**Can Monland use my screen?**

Not by itself: ask Monland to add a computer-use MCP server, such as [cua-driver](https://github.com/trycua/cua/tree/main/libs/cua-driver), to the device whose screen it should use.

**I don't trust its unlimited tool calling. Can I sandbox Monland?**

Yes, with [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/). Run `monland device` inside the sandbox and on no other computer, pointed at your server outside it (`http://host.docker.internal:8788` if it runs on the same PC), and let the sandbox reach it: `sbx policy allow network localhost:8788`. That device's MCP servers run in the sandbox too.

**How can I reach Monland from outside my home network?**

With Tailscale: ask your mon to set up Tailscale Serve on HTTPS port 443, pointing at `http://127.0.0.1:8788`. Only your own Tailscale devices can reach it, not the whole internet.

**How can I give Monland administrator rights?**

- Linux: set up passwordless sudo (run `sudo visudo` and then add the line `your_username ALL=(ALL) NOPASSWD: ALL`).
- Windows: run `sudo monland device -d` and be sure to enable the sudo option in settings when it prompts you.

Be aware of the risks. Your mon will have the power to break your computer, and potential vulnerabilities in Monland will leave your devices more exposed.

**Can others use my server?**

No: a server has one owner. Anthropic and OpenAI don't allow sharing a subscription.

License
-------

Apache-2.0 (LICENSE).

Copyright 2026 Higher Order Company.

Copyright 2026 Maarten de Jong.
