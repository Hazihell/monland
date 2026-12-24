import type { Card } from "../../protocol/extension.ts";
import { masked } from "./secrets.ts";
import { cast, look, owners, send, type Owner } from "./tabs.ts";
import { request, send as say } from "./wire.ts";

const MOST = 5;
const UNSEEN_MS = 30e3;
const LOOK_MS = 500;
const WIDTH_MOST = 1280;

let cards = 0;

// what a mon's tab shows, for a user who wants to see it: nothing is asked of
// the page while no one looks
export class Watch {
  private readonly key = "watch-" + ++cards;
  private put = "";
  private session = "";
  private n = 0;
  private held: { data: string; ack: () => void } | null = null;
  private wanted = false;
  private watched = 0;
  private timer: Timer | null = null;

  private constructor(private readonly owner: Owner) {}

  static show(owner: Owner): void {
    if (owner.tab === null || owner.hand !== null) {
      owner.watch?.end();
    } else if (owner.watch !== null || owners().filter((o) => o.mon === owner.mon && o.watch !== null).length < MOST) {
      owner.watch ??= new Watch(owner);
      owner.watch.draw().catch(() => {});
    }
  }

  private async draw(): Promise<void> {
    const { owner } = this;
    const seen = owner.tab === null ? null : await look(owner.tab);
    const host = seen === null ? "" : URL.parse(seen.url)?.host ?? "";
    if (seen === null || host === "" || owner.watch !== this) {
      return;
    }
    const card: Card = {
      key: this.key, title: masked((owner.submon === undefined ? "Browsing " : "A submon is browsing ") + host).slice(0, 200), waits: false, folded: true,
      blocks: [
        { $: "live", width: Math.round(seen.view.w), height: Math.round(seen.view.h), takes: [], spots: [] },
        { $: "buttons", buttons: [{ action: "control", label: "Take control", look: "plain" }] },
      ],
    };
    const text = JSON.stringify(card);
    if (text !== this.put) {
      this.put = text;
      await request({ $: "card", mon: owner.mon, card });
    }
  }

  is(card: string): boolean {
    return this.key === card;
  }

  next(): void {
    [this.watched, this.wanted] = [Date.now(), true];
    this.timer ??= setInterval(() => void this.follow().catch(() => {}), LOOK_MS);
    void this.follow().catch(() => {});
    this.give();
  }

  private async follow(): Promise<void> {
    const now = this.owner.tab?.session ?? "";
    if (Date.now() - this.watched > UNSEEN_MS) {
      this.rest();
      return;
    }
    if (now === this.session) {
      return;
    }
    this.leave();
    this.session = now;
    if (now !== "") {
      cast(now, ({ data, sessionId }) => {
        this.held?.ack();
        this.held = { data, ack: () => void send(now, "Page.screencastFrameAck", { sessionId }).catch(() => {}) };
        this.give();
      });
      await send(now, "Page.startScreencast", { format: "jpeg", quality: 70, maxWidth: WIDTH_MOST, maxHeight: 2 * WIDTH_MOST });
      await this.draw();
    }
  }

  private give(): void {
    if (this.held !== null && this.wanted) {
      const { data, ack } = this.held;
      say({ $: "frame", card: this.key, n: ++this.n, type: "image/jpeg", data });
      [this.held, this.wanted] = [null, false];
      ack();
    }
  }

  private leave(): void {
    if (this.session !== "") {
      cast(this.session, null);
      send(this.session, "Page.stopScreencast").catch(() => {});
      [this.session, this.held] = ["", null];
    }
  }

  private rest(): void {
    this.timer !== null && clearInterval(this.timer);
    this.timer = null;
    this.leave();
  }

  end(): void {
    this.owner.watch = null;
    this.rest();
    void request({ $: "uncard", card: this.key });
  }
}
