import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ComponentType } from "react";
import type { Item, Shown, Spec, State } from "./item.ts";

export type Piece = {
  monland: {
    mon: { id: string; name: string };
    call: (name: string, input?: Record<string, unknown>) => Promise<string>;
    go: (path: string, how?: { replace?: boolean; back?: boolean }) => void;
    add: (link: { path: string; label: string; name?: string; answer?: string }) => void;
    view: (picture: HTMLImageElement) => void;
    note: (text: string) => void;
    Markdown: ComponentType<{ text: string; line?: boolean }>;
    Waits: ComponentType;
    Answers: ComponentType<{ wait: string }>;
  };
  state: unknown;
  path: string;
  waits: number;
  submon?: string;
  visit?: { no: number; back: boolean; fresh: boolean };
};

type Given = { id?: number; text?: string; topic?: string; state?: Exclude<State, "waiting"> };

export type Send = (args: { action: "add" | "update"; items: Given[] } | { action: "remove"; ids: number[] }) => Promise<boolean>;

const SENDING = Symbol("sending");

type Tick = { list: string; id: number; state: State; over: unknown };

// what an item's page, its head and its foot share, each drawn apart. read: the
// ids of what asks for a yes and was there as the page opened, or was read since;
// null: the page isn't there. whole: an item whose state came without its spec
type Open = { at: string; read: ReadonlySet<string> | null; editing: boolean; whole: { of: Shown; item: Item } | null };

type Shared = { ticks: Tick[]; open: Open | null };

let shared: Shared = { ticks: [], open: null };
const HEARS = new Set<() => void>();

function hear(then: () => void): () => void {
  HEARS.add(then);
  return () => HEARS.delete(then);
}

function share(next: Partial<Shared>): void {
  shared = { ...shared, ...next };
  HEARS.forEach((then) => then());
}

function useShared(): Shared {
  return useSyncExternalStore(hear, () => shared);
}

function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const NONE: Shown[] = [];

// a tick shows as soon as it is made, and holds while it is sent: a list that
// comes meanwhile doesn't take it back. One that came before the answer may be
// older than the tick, so it stays over that till the next
export function useTodo({ monland, state, submon }: Piece): [Shown[], Send] {
  const list = submon ?? monland.mon.id;
  const now = useRef(state);
  useEffect(() => {
    now.current = state;
  });
  const server = (state as { items: Shown[] } | null)?.items ?? NONE;
  const on = useShared().ticks.filter((t) => t.list === list && (t.over === SENDING || t.over === state));
  const items = on.length === 0 ? server : server.map((i) => {
    const tick = on.findLast((t) => t.id === i.id);
    return tick === undefined ? i : { ...i, state: tick.state } as Shown;
  });
  const send: Send = useCallback(async (args) => {
    const [one] = args.action === "update" ? args.items : [];
    const tick: Tick | null = one?.id === undefined || one.state === undefined ? null : { list, id: one.id, state: one.state, over: SENDING };
    if (tick !== null) {
      share({ ticks: [...shared.ticks, tick] });
    }
    const ok = await monland.call("change", args).then(() => true, (err: unknown) => {
      monland.note(why(err));
      return false;
    });
    if (tick !== null) {
      const rest = shared.ticks.filter((t) => t !== tick && (t.list !== list || t.over === SENDING || t.over === now.current));
      share({ ticks: ok ? [...rest, { ...tick, over: now.current }] : rest });
    }
    return ok;
  }, [list, monland]);
  return [items, send];
}

function asking(spec: Spec | undefined): string[] {
  return spec === undefined ? [] : spec.$ === "asked" ? [spec.id] : spec.asks.map((a) => a.id);
}

const OF_ITEM = /^\/(\d+)\/?(?=$|[?#])/;

export function item_of(path: string): number | null {
  const [, id] = OF_ITEM.exec(path) ?? [];
  return id === undefined ? null : Number(id);
}

type Opened = { shown: Shown | undefined; item: Item | undefined; read: Open["read"]; editing: boolean; items: Shown[]; send: Send; set: (next: { read?: string; editing?: boolean }) => void };

// shown: the item as the list has it; item: whole, once it is there
export function useOpened(piece: Piece, id: number): Opened {
  const [items, send] = useTodo(piece);
  const at = piece.monland.mon.id + "/" + id;
  const { open: any } = useShared();
  const open = any?.at === at ? any : null;
  const shown = items.find((i) => i.id === id);
  const item = shown?.less === undefined ? shown : open?.whole == null ? undefined : { ...open.whole.item, state: shown.state } as Item;
  return {
    shown, item, items, send, read: open?.read ?? null, editing: open?.editing ?? false,
    set: ({ read, editing }) => {
      const was = shared.open;
      if (was?.at === at) {
        share({ open: { ...was, read: read === undefined || was.read === null ? was.read : new Set([...was.read, read]), editing: editing ?? was.editing } });
      }
    },
  };
}

// the page's own part: opens what the three share, and asks for what the state
// came without
export function useOpening({ monland }: Piece, id: number, { shown, item }: Opened): void {
  const at = monland.mon.id + "/" + id;
  useLayoutEffect(() => {
    share({ open: { at, read: null, editing: false, whole: null } });
    return () => {
      if (shared.open?.at === at) {
        share({ open: null });
      }
    };
  }, [at]);
  useLayoutEffect(() => {
    if (item !== undefined && shared.open?.at === at && shared.open.read === null) {
      share({ open: { ...shared.open, read: new Set(asking(item.spec)) } });
    }
  }, [at, item]);
  const less = shown?.less === undefined ? undefined : shown;
  useEffect(() => {
    if (less === undefined) {
      return undefined;
    }
    let left = false;
    monland.call("whole", { id }).then((text) => {
      if (!left && shared.open?.at === at) {
        const got: unknown = JSON.parse(text);
        share({ open: { ...shared.open, whole: { of: less, item: got as Item } } });
      }
    }, (err: unknown) => left || monland.note(why(err)));
    return () => {
      left = true;
    };
  }, [monland, at, id, less]);
}
