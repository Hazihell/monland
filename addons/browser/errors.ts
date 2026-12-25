import { masked_all } from "./secrets.ts";
import { agent, secrets_in, type Look, type Owner } from "./tabs.ts";

const LINE_MOST = 500;
const LISTED = 40;

type Heard = { data: { messages?: Array<{ type: string; text: string }>; errors?: Array<{ text: string }>; requests?: Array<{ method: string; url: string; status?: number; error?: string }> } };

async function heard(owner: Owner, ...what: string[]): Promise<Heard["data"]> {
  const all: unknown = JSON.parse(await agent(owner, "--json", ...what));
  return (all as Heard).data;
}

export async function errors(owner: Owner, seen: Look): Promise<string> {
  const { messages = [] } = await heard(owner, "console");
  const { errors: thrown = [] } = await heard(owner, "errors");
  const { requests = [] } = await heard(owner, "network", "requests");
  const all = [
    ...messages.filter((m) => m.type === "error" || m.type === "assert").map((m) => ({ kind: "console: ", text: m.text })),
    ...thrown.map((e) => ({ kind: "thrown: ", text: e.text })),
    ...requests.filter((r) => r.error !== undefined || (r.status ?? 0) >= 400).map((r) => ({ kind: (r.error ?? String(r.status)) + ": ", text: r.method + " " + r.url })),
  ];
  const texts = masked_all(all.map((x) => x.text), secrets_in(seen));
  const counted = Map.groupBy(all.map((x, k) => x.kind + texts[k].replace(/\s*\n\s*/g, " ").slice(0, LINE_MOST)), (line) => line);
  const lines = [...counted].map(([line, same]) => line + (same.length > 1 ? " (" + same.length + " times)" : ""));
  return lines.slice(0, LISTED).join("\n") + (lines.length > LISTED ? "\n(" + (lines.length - LISTED) + " more.)" : "");
}
