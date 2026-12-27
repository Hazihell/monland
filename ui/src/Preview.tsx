import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { PreviewPage, Place as In } from "../../protocol/addon.ts";
import { api, failure } from "./api.ts";
import { Blank } from "./Blank.tsx";
import { Cards } from "./Cards.tsx";
import { Addon } from "./Addons.tsx";
import { Group } from "./Form.tsx";
import { useMonland } from "./monland.ts";
import { Drawn, load as load_piece } from "./Pieces.tsx";
import { Place } from "./Rows.tsx";

// whoever opens it may be signed in: what is pressed here is still no one's
const send = window.fetch.bind(window);
window.fetch = Object.assign((at: RequestInfo | URL, init?: RequestInit) => send(at, { ...init, credentials: "omit" }), send);

const NOWHERE = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() });

const TITLES = { head: "Its page's head", page: "Its page", panel: "Beside the chat", submon: "On a submon's page", card: "The card for a link to its page", settings: "Its settings screen" } satisfies Partial<Record<In, string>>;

function Places(): ReactNode {
  const pieces = useMonland((s) => s.pieces);
  useEffect(() => pieces.forEach(load_piece), [pieces]);
  const gone = <Blank>It crashed or can't be loaded. The console says why.</Blank>;
  return (
    <>
      {pieces.filter((piece) => piece.places.includes("menu")).map((piece) => <Place key="menu"><Group title="In the mon menu"><div className="w-70 max-w-full rounded-3xl bg-popover px-4.5 py-4 font-medium ring-1 ring-foreground/5 [--row-gap:--spacing(3.5)] dark:ring-foreground/20 [&_svg]:text-act-ink"><Drawn piece={piece} place="menu" mon="" fallback={gone} /></div></Group></Place>)}
      {pieces.flatMap((piece) => (Object.keys(TITLES) as Array<keyof typeof TITLES>).filter((place) => piece.places.includes(place)).map((place) => <Place key={place}><Group title={TITLES[place]}><Drawn piece={piece} place={place} mon="" fallback={gone} /></Group></Place>))}
    </>
  );
}

export function Preview({ id }: { id: string }): ReactNode {
  const [open, show] = useState<string>();
  const [full, setFull] = useState(false);
  const [got, setGot] = useState<PreviewPage | string | null>(null);
  const load = useCallback(() => api("/api/previews/:id", { id }).then((page) => {
    page.ok && useMonland.setState({ mon: "", cards: page.data.cards, puts: page.data.puts, pieces: page.data.piece === null ? [] : [page.data.piece] });
    setGot(page.ok ? page.data : failure(page));
  }), [id]);
  useEffect(() => void load(), [load]);
  return got === null ? null : typeof got === "string" ? <Blank>{got}</Blank> : (
    <RouterContextProvider router={NOWHERE}><main className="page">
      <div className="scroll py-6">
        <Cards step={{ open, full, show, fill: (_, on) => setFull(on), hide: () => show(undefined) }} />
        <Places />
        <Place><Group><Addon x={got.addon} load={load} open /></Group></Place>
      </div>
    </main></RouterContextProvider>
  );
}
