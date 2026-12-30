import { useCallback, useEffect, useLayoutEffect, useRef, type ComponentType } from "react";
import { asked_ids, type Shown, type State } from "./item.ts";
import { shared_state } from "./state.ts";

export type Piece = {
  monland: {
    mon: { id: string; name: string };
    call: (name: string, input?: Record<string, unknown>) => Promise<string>;
    go: (path: string, how?: { replace?: boolean; back?: boolean }) => void;
    add: (link: { path: string; label: string; name?: string; answer?: string }) => void;
    open: (to: { mon: string; submon?: string }) => void;
    view: (picture: HTMLImageElement) => void;
    note: (text: string) => void;
    Markdown: ComponentType<{ text: string; line?: boolean }>;
    Waits: ComponentType;
    Answers: ComponentType<{ wait: string }>;
    Switch: ComponentType;
    Face: ComponentType<{ submon: string; size: number }>;
  };
  state: unknown;
  path: string;
  waits: number;
  submon?: string;
  visit?: { no: number; back: boolean; fresh: boolean };
  open?: string;
};

type Given = { id?: number; text?: string; topic?: string; state?: Exclude<State, "waiting"> };

export type Send = (args: { action: "add" | "update"; items: Given[] } | { action: "remove"; ids: number[] }) => Promise<boolean>;

const SENDING = Symbol("sending");

type Tick = { list: string; id: number; state: State; over: unknown };

// what an item's page, its head and its foot share, each drawn apart. read: the
// ids of what asks for a yes and was there as the page opened, or was read since;
// null: the page isn't there. whole: an item the state has without its spec, or
// not at all, done long ago; its item null when there is none
type Open = { at: string; read: ReadonlySet<string> | null; editing: boolean; whole: { item: Shown | null } | null };

type Shared = { ticks: Tick[]; open: Open | null };

const SHARED = shared_state<Shared>({ ticks: [], open: null });

export function why(err: unknown): string {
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
  const on = SHARED.use().ticks.filter((t) => t.list === list && (t.over === SENDING || t.over === state));
  const items = on.length === 0 ? server : server.map((i) => {
    const tick = on.findLast((t) => t.id === i.id);
    return tick === undefined ? i : { ...i, state: tick.state };
  });
  const send: Send = useCallback(async (args) => {
    const [one] = args.action === "update" ? args.items : [];
    const tick: Tick | null = one?.id === undefined || one.state === undefined ? null : { list, id: one.id, state: one.state, over: SENDING };
    if (tick !== null) {
      SHARED.share({ ticks: [...SHARED.now().ticks, tick] });
    }
    const ok = await monland.call("change", args).then(() => true, (err: unknown) => {
      monland.note(why(err));
      return false;
    });
    if (tick !== null) {
      const rest = SHARED.now().ticks.filter((t) => t !== tick && (t.list !== list || t.over === SENDING || t.over === now.current));
      SHARED.share({ ticks: ok ? [...rest, { ...tick, over: now.current }] : rest });
    }
    return ok;
  }, [list, monland]);
  return [items, send];
}

type Task = { id: number; text: string; state: State };

export function task_in(state: unknown): Task | null {
  return (state as { task?: Task } | null)?.task ?? null;
}

export function done_in(state: unknown): number {
  return (state as { done?: number } | null)?.done ?? 0;
}

type Opened = { listed: Shown | undefined; shown: Shown | undefined; item: Shown | undefined; gone: boolean; read: Open["read"]; editing: boolean; send: Send; set: (next: { read?: string; editing?: boolean }) => void };

// listed: the item as the state has it; shown: the same, or as it was asked
// for; item: whole, once it is there
export function useOpened(piece: Piece, id: number): Opened {
  const [items, send] = useTodo(piece);
  const at = piece.monland.mon.id + "/" + id;
  const { open: any } = SHARED.use();
  const open = any?.at === at ? any : null;
  const listed = items.find((i) => i.id === id);
  const got = open?.whole?.item ?? undefined;
  return {
    listed, send,
    shown: listed ?? got,
    item: listed?.less === undefined ? listed ?? got : got === undefined ? undefined : { ...got, state: listed.state },
    gone: listed === undefined && open?.whole?.item === null,
    read: open?.read ?? null, editing: open?.editing ?? false,
    set: ({ read, editing }) => {
      const was = SHARED.now().open;
      if (was?.at === at) {
        SHARED.share({ open: { ...was, read: read === undefined || was.read === null ? was.read : new Set([...was.read, read]), editing: editing ?? was.editing } });
      }
    },
  };
}

// the page's own part: opens what the three share, and asks for what the state
// came without
export function useOpening({ monland, state }: Piece, id: number, { listed, item }: Opened): void {
  const at = monland.mon.id + "/" + id;
  useLayoutEffect(() => {
    SHARED.share({ open: { at, read: null, editing: false, whole: null } });
    return () => {
      if (SHARED.now().open?.at === at) {
        SHARED.share({ open: null });
      }
    };
  }, [at]);
  useLayoutEffect(() => {
    const { open } = SHARED.now();
    if (item !== undefined && open?.at === at && open.read === null) {
      SHARED.share({ open: { ...open, read: new Set(asked_ids(item.spec)) } });
    }
  }, [at, item]);
  // one the state doesn't have changes with it all the same
  const lacks = listed === undefined ? state : listed.less === undefined ? null : listed;
  useEffect(() => {
    if (lacks === null) {
      return undefined;
    }
    let left = false;
    monland.call("whole", { id }).then((text) => {
      const { open } = SHARED.now();
      if (!left && open?.at === at) {
        const got: unknown = JSON.parse(text);
        SHARED.share({ open: { ...open, whole: { item: got as Shown | null } } });
      }
    }, (err: unknown) => left || monland.note(why(err)));
    return () => {
      left = true;
    };
  }, [monland, at, id, lacks]);
}
