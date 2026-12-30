import { PuzzlePieceIcon } from "@phosphor-icons/react";
import { Link, useRouter, type LinkComponentProps } from "@tanstack/react-router";
import { cn } from "cn";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { MON_ID } from "../../lib/ids.ts";
import type { Link as Linked, Piece } from "../../protocol/addon.ts";
import { Badge } from "./kit/kit.ts";
import { label_soon, useLabel } from "./labels.ts";
import { useMonland } from "./monland.ts";
import { Drawn, is_loaded, load, page_at } from "./Pieces.tsx";

const MON_PAGE = new RegExp("^/m/(" + MON_ID + ")(/[^?#]+)([?#].*)?$");

type At = { piece: Piece; mon: string; path: string };

function at_of(pieces: Piece[], to: string): At | null {
  const [, mon, rest, more = ""] = MON_PAGE.exec(to) ?? [];
  const at = mon === undefined ? null : page_at(pieces, mon, "/m/" + mon + rest);
  return at === null ? null : { piece: at.piece, mon, path: at.rest + more };
}

export function useAt(to: string): At | null {
  return at_of(useMonland((s) => s.pieces), to);
}

const IN_TEXT = /\]\((\/m\/[^\s)]+)\)/g;

// asked as the messages come, so that a name is there before its link is
export function useNamed(texts: string[]): void {
  const pieces = useMonland((s) => s.pieces);
  useEffect(() => {
    texts.flatMap((text) => [...text.matchAll(IN_TEXT)]).forEach(([, to]) => {
      const at = at_of(pieces, to);
      at !== null && label_soon(at);
    });
  }, [pieces, texts]);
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

export function Mark({ text }: { text: string | undefined }): ReactNode {
  return text === undefined ? null : <> <span className="text-xs font-normal whitespace-nowrap text-muted-foreground tabular-nums">{text}</span></>;
}

// what a submon is for, by its name now where its addon tells it
export function LinkName({ link, mon }: { link: Linked; mon: string }): ReactNode {
  const piece = useMonland((s) => s.pieces.find((x) => x.addon === link.addon));
  const { label, mark } = useLabel(piece === undefined ? null : { piece, mon, path: "/" + link.key }) ?? link;
  return <>{label}<Mark text={mark} /></>;
}

export function AddonLink({ to, away, children }: { to: string; away: ReactNode; children: ReactNode }): ReactNode {
  const at = useAt(to);
  const held = useContext(LinksHeld);
  const now = useLabel(at);
  const chip = useRef<HTMLAnchorElement>(null);
  // a name that comes late would move what the user reads: it waits till its
  // message is out of their sight
  const [shown, setShown] = useState(now);
  if (now !== shown && !held) {
    setShown(now);
  }
  useEffect(() => {
    if (now === shown || chip.current === null) {
      return undefined;
    }
    const sight = new IntersectionObserver(([{ isIntersecting }]) => isIntersecting || setShown(now));
    sight.observe(chip.current.closest("[data-slot=message]") ?? chip.current);
    return () => sight.disconnect();
  }, [now, shown]);
  return at === null ? away : <Badge ref={chip} variant="secondary" className="h-auto max-w-full shrink py-1 align-middle no-underline" render={<To to={to} />}><AddonIcon icon={at.piece.icon} className="shrink-0" /><span className="min-w-0 text-start whitespace-normal wrap-anywhere">{shown === undefined ? children : <>{shown.mark === undefined ? null : <span className="font-normal text-muted-foreground tabular-nums">{shown.mark} </span>}{shown.label}</>}</span></Badge>;
}

export const LinkCards = createContext(false);

export const LinksHeld = createContext(false);

export const CameWhileHeld = createContext(false);

export function LinkCard({ to, children }: { to: string; children: ReactNode }): ReactNode {
  const at = useAt(to);
  const cards = useContext(LinkCards);
  const held = useContext(LinksHeld);
  const came = useContext(CameWhileHeld);
  const piece = cards && at?.piece.places.includes("card") === true ? at.piece : null;
  const box = useRef<HTMLDivElement>(null);
  // a card may show while links are held only where no link stood before it
  const may = useRef(piece !== null && is_loaded(piece) && !came);
  const [shown, setShown] = useState(false);
  const look = useCallback((first: boolean) => {
    const full = box.current?.querySelector("[data-addon]:not(:empty)") != null;
    may.current = full ? may.current || !held : may.current && !first;
    setShown(full && may.current);
  }, [held]);
  useEffect(() => piece === null ? undefined : load(piece), [piece]);
  useLayoutEffect(() => {
    if (box.current === null) {
      return undefined;
    }
    look(false);
    const changes = new MutationObserver(() => flushSync(() => look(false)));
    changes.observe(box.current, { childList: true, subtree: true });
    return () => changes.disconnect();
  }, [piece, look]);
  return at === null || piece === null ? children : (
    <div>
      <div ref={box} className={cn(!shown && "invisible h-0 overflow-hidden")}><Drawn piece={piece} place="card" mon={at.mon} path={at.path} onFirst={() => look(true)} /></div>
      {shown ? null : children}
    </div>
  );
}
