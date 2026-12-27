import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { PreviewPage } from "../../protocol/addon.ts";
import { api, failure } from "./api.ts";
import { Blank } from "./Blank.tsx";
import { Cards } from "./Cards.tsx";
import { Addon } from "./Addons.tsx";
import { Group } from "./Form.tsx";
import { useMonland } from "./monland.ts";
import { Drawn, usePieces } from "./Pieces.tsx";
import { Place } from "./Rows.tsx";

// whoever opens it may be signed in: what is pressed here is still no one's
const send = window.fetch.bind(window);
window.fetch = Object.assign((at: RequestInfo | URL, init?: RequestInit) => send(at, { ...init, credentials: "omit" }), send);

function Places(): ReactNode {
  const [menu, page] = [usePieces("menu"), usePieces("page")];
  const gone = <Blank>It crashed or can't be loaded. The console says why.</Blank>;
  return (
    <>
      {menu.map((piece) => <Place key="menu"><Group title="In the mon menu"><div className="w-70 max-w-full rounded-3xl bg-popover px-4.5 py-4 font-medium ring-1 ring-foreground/5 [--row-gap:--spacing(3.5)] dark:ring-foreground/20 [&_svg]:text-act-ink"><Drawn piece={piece} place="menu" mon="" fallback={gone} /></div></Group></Place>)}
      {page.map((piece) => <Place key="page"><Group title="Its page"><Drawn piece={piece} place="page" mon="" fallback={gone} /></Group></Place>)}
    </>
  );
}

export function Preview({ id }: { id: string }): ReactNode {
  const [open, show] = useState<string>();
  const [got, setGot] = useState<PreviewPage | string | null>(null);
  const load = useCallback(() => api("/api/previews/:id", { id }).then((page) => {
    // no intro plays here, and a card's buttons wait for it to end
    page.ok && useMonland.setState({ cards: page.data.cards, pieces: page.data.piece === null ? [] : [page.data.piece], intro: false });
    setGot(page.ok ? page.data : failure(page));
  }), [id]);
  useEffect(() => void load(), [load]);
  return got === null ? null : typeof got === "string" ? <Blank>{got}</Blank> : (
    <main className="page">
      <div className="scroll py-6">
        <Cards step={{ open, show, hide: () => show(undefined) }} />
        <Places />
        <Place><Group><Addon x={got.addon} load={load} open /></Group></Place>
      </div>
    </main>
  );
}
