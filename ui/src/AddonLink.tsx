import { PuzzlePieceIcon } from "@phosphor-icons/react";
import { Link, useRouter, type LinkComponentProps } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { MON_ID } from "../../lib/ids.ts";
import type { Piece } from "../../protocol/addon.ts";
import { Badge } from "./kit/kit.ts";
import { useMonland } from "./monland.ts";
import { Drawn, load, page_at } from "./Pieces.tsx";

const MON_PAGE = new RegExp("^/m/(" + MON_ID + ")(/[^?#]+)([?#].*)?$");

type At = { piece: Piece; mon: string; path: string };

function useAt(to: string): At | null {
  const pieces = useMonland((s) => s.pieces);
  const [, mon, rest, more = ""] = MON_PAGE.exec(to) ?? [];
  const at = mon === undefined ? null : page_at(pieces, mon, "/m/" + mon + rest);
  return at === null ? null : { piece: at.piece, mon, path: at.rest + more };
}

// a link to an address given as one text, a query and a hash in it
export function To({ to, ...props }: { to: string } & Omit<LinkComponentProps, "to" | "search" | "hash">): ReactNode {
  const { pathname, search, hash } = new URL(to, location.origin);
  const router = useRouter();
  return <Link {...props} to={pathname as "/"} search={router.options.parseSearch(search)} hash={hash.slice(1)} />;
}

export function AddonLink({ to, away, children }: { to: string; away: ReactNode; children: ReactNode }): ReactNode {
  return useAt(to) === null ? away : <Badge variant="secondary" className="h-auto max-w-full shrink py-1 align-middle no-underline" render={<To to={to} />}><PuzzlePieceIcon className="shrink-0" /><span className="truncate">{children}</span></Badge>;
}

// the link's addon draws its card in the link's place, which is there again
// while the card draws nothing
export function LinkCard({ to, children }: { to: string; children: ReactNode }): ReactNode {
  const at = useAt(to);
  return at === null || !at.piece.places.includes("card") ? children : <Carded {...at}>{children}</Carded>;
}

function Carded({ piece, mon, path, children }: At & { children: ReactNode }): ReactNode {
  useEffect(() => load(piece), [piece]);
  return (
    <div>
      <Drawn piece={piece} place="card" mon={mon} path={path} />
      <div className="[[data-addon]:not(:empty)+&]:hidden">{children}</div>
    </div>
  );
}
