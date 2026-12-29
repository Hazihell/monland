import APP from "./guide/app.md" with { type: "text" };
import BACKGROUND from "./guide/background.md" with { type: "text" };
import CARDS from "./guide/cards.md" with { type: "text" };
import KEEP from "./guide/keep.md" with { type: "text" };
import MANIFEST from "./guide/manifest.md" with { type: "text" };
import PACKAGES from "./guide/packages.md" with { type: "text" };
import PROTOCOL from "./guide/protocol.md" with { type: "text" };
import PUT from "./guide/put.md" with { type: "text" };
import SECRETS from "./guide/secrets.md" with { type: "text" };
import START from "./guide/start.md" with { type: "text" };
import STARTS from "./guide/starts.md" with { type: "text" };
import TOOLS from "./guide/tools.md" with { type: "text" };
import TRY from "./guide/try.md" with { type: "text" };

const ALL: Record<string, string> = { start: START, manifest: MANIFEST, tools: TOOLS, cards: CARDS, app: APP, put: PUT, starts: STARTS, secrets: SECRETS, background: BACKGROUND, try: TRY, keep: KEEP, packages: PACKAGES, protocol: PROTOCOL };

export namespace Guide {

  export const TOPICS = Object.keys(ALL).join(", ");

  export function of(topic: string): string | null {
    return Object.hasOwn(ALL, topic) ? ALL[topic] : null;
  }

}
