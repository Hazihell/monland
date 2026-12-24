import { download } from "./chrome.ts";
import type { MonId } from "./tabs.ts";
import { request } from "./wire.ts";

export namespace Download {

  const CARD = "download";
  const mons = new Set<MonId>();
  let busy = false;

  async function show(text: string, blocks: Array<{ $: "progress"; label: string; done: number; total: number }> = []): Promise<void> {
    const [mon] = mons;
    await request({ $: "card", mon, card: { key: CARD, title: "Download a browser?", waits: !busy, folded: false, blocks: [
      { $: "text", text }, ...blocks,
      ...(busy ? [] : [{ $: "buttons" as const, buttons: [{ action: "download", label: "Download", look: "main" as const }, { action: "no", label: "No", look: "plain" as const }] }]),
    ] } });
  }

  export function ask(mon: MonId): void {
    mons.add(mon);
    busy || void show("Your mon wants to open a web page, and no Brave, Chrome, Edge or Chromium is on the server's computer. Download Chrome for Testing, about 200 MB, from Google into Monland's folder?");
  }

  export function is(card: string): boolean {
    return card === CARD;
  }

  export async function act(action: string): Promise<void> {
    if (busy) {
      return;
    }
    let said = "The user doesn't want a browser downloaded. Do without one.";
    if (action === "download") {
      busy = true;
      let last = 0;
      const megabytes = (n: number) => Math.round(n / 1e6);
      try {
        await download((done, total) => {
          if (Date.now() - last > 1000) {
            last = Date.now();
            void show("Chrome for Testing is downloaded into Monland's folder.", [{ $: "progress", label: "Megabytes", done: megabytes(done), total: megabytes(total) }]);
          }
        });
        said = "The browser is there now. Go on.";
      } catch (err) {
        busy = false;
        await show("It couldn't be downloaded: " + (err instanceof Error ? err.message : String(err)) + ". Try again?");
        return;
      }
      busy = false;
    }
    await request({ $: "uncard", card: CARD });
    for (const mon of mons) {
      await request({ $: "tell", mon, text: said });
    }
    mons.clear();
  }

}
