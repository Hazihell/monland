import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { PreviewPage } from "../../protocol/addon.ts";
import { api, failure } from "./api.ts";
import { Blank } from "./Blank.tsx";
import { Cards } from "./Cards.tsx";
import { Addon } from "./Addons.tsx";
import { Group } from "./Form.tsx";
import { useMonland } from "./monland.ts";
import { Place } from "./Rows.tsx";

// whoever opens it may be signed in: what is pressed here is still no one's
const send = window.fetch.bind(window);
window.fetch = Object.assign((at: RequestInfo | URL, init?: RequestInit) => send(at, { ...init, credentials: "omit" }), send);

export function Preview({ id }: { id: string }): ReactNode {
  const [open, show] = useState<string>();
  const [got, setGot] = useState<PreviewPage | string | null>(null);
  const load = useCallback(() => api("/api/previews/:id", { id }).then((page) => {
    page.ok && useMonland.setState({ cards: page.data.cards });
    setGot(page.ok ? page.data : failure(page));
  }), [id]);
  useEffect(() => void load(), [load]);
  return got === null ? null : typeof got === "string" ? <Blank>{got}</Blank> : (
    <main className="page">
      <div className="scroll py-6">
        <Cards step={{ open, show, hide: () => show(undefined) }} />
        <Place><Group><Addon x={got.addon} load={load} open /></Group></Place>
      </div>
    </main>
  );
}
