import { PuzzlePieceIcon } from "@phosphor-icons/react";
import { Link, useRouter, type LinkComponentProps } from "@tanstack/react-router";
import { cn } from "cn";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { MON_ID } from "../../lib/ids.ts";
import type { Piece } from "../../protocol/addon.ts";
import { Badge } from "./kit/kit.ts";
import { useMonland } from "./monland.ts";
import { Drawn, load, page_at, useThere } from "./Pieces.tsx";

const MON_PAGE = new RegExp("^/m/(" + MON_ID + ")(/[^?#]+)([?#].*)?$");

type At = { piece: Piece; mon: string; path: string };

function useAt(to: string): At | null {
  const pieces = useMonland((s) => s.pieces);
  const [, mon, rest, more = ""] = MON_PAGE.exec(to) ?? [];
  const at = mon === undefined ? null : page_at(pieces, mon, "/m/" + mon + rest);
  return at === null ? null : { piece: at.piece, mon, path: at.rest + more };
}

export function AddonIcon({ icon, bold = false, className }: { icon: string | undefined; bold?: boolean; className?: string }): ReactNode {
  return icon === undefined ? <PuzzlePieceIcon weight={bold ? "bold" : "regular"} className={className} /> : <svg viewBox="0 0 256 256" fill="currentColor" aria-hidden className={cn("size-4", className)} {...(bold ? { stroke: "currentColor", strokeWidth: 8 } : {})}><path d={icon} /></svg>;
}

export function LinkIcon({ to, className }: { to: string; className?: string }): ReactNode {
  return <AddonIcon icon={useAt(to)?.piece.icon} className={className} />;
}

export function To({ to, ...props }: { to: string } & Omit<LinkComponentProps, "to" | "search" | "hash">): ReactNode {
  const { pathname, search, hash } = new URL(to, location.origin);
  const router = useRouter();
  return <Link {...props} to={pathname as "/"} search={router.options.parseSearch(search)} hash={hash.slice(1)} />;
}

export function AddonLink({ to, away, children }: { to: string; away: ReactNode; children: ReactNode }): ReactNode {
  const at = useAt(to);
  return at === null ? away : <Badge variant="secondary" className="h-auto max-w-full shrink py-1 align-middle no-underline" render={<To to={to} />}><AddonIcon icon={at.piece.icon} className="shrink-0" /><span className="truncate">{children}</span></Badge>;
}

// whether a link on a line of its own is the card of the page it leads to
export const LinkCards = createContext(false);

// whether the user reads further up in the chat: a link they may have on the
// screen then stays one, as a card in its place would move what they read
export const ReadsUp = createContext(false);

// whether what this is in came to the chat, or was written to its end, since
export const CameSince = createContext(false);

export function LinkCard({ to, children }: { to: string; children: ReactNode }): ReactNode {
  const at = useAt(to);
  const cards = useContext(LinkCards);
  const up = useContext(ReadsUp);
  const piece = cards && at?.piece.places.includes("card") === true ? at.piece : null;
  const there = useThere(piece);
  const came = useContext(CameSince);
  const [drawn, setDrawn] = useState(there && !came);
  if (there && !up && !drawn) {
    setDrawn(true);
  }
  useEffect(() => piece === null ? undefined : load(piece), [piece]);
  return at === null || piece === null || !drawn ? children : (
    <div>
      <Drawn piece={piece} place="card" mon={at.mon} path={at.path} />
      <div className="[[data-addon]:not(:empty)+&]:hidden">{children}</div>
    </div>
  );
}
