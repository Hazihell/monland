import { Collapsible } from "@base-ui/react/collapsible";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useCallback, useLayoutEffect, useState, type ReactNode } from "react";
import { Icon, ICONS } from "./icons.tsx";
import { ItemFoot, ItemHead, ItemPage } from "./ItemPage.tsx";
import type { Shown } from "./item.ts";
import { Badge, Blank, Dots, useSettled } from "./kit.tsx";
import { Rows } from "./Rows.tsx";
import { item_of, useTodo, type Piece } from "./shared.ts";

export { SpecCard as Card } from "./Card.tsx";
export { Settings, SettingsFoot, SettingsHead } from "./Settings.tsx";

const paged = (i: Shown) => i.spec !== undefined || i.files !== undefined || i.less !== undefined;

const left_of = (items: Shown[]) => items.filter((i) => i.state !== "done").length;

export function Menu(piece: Piece): ReactNode {
  const { waits } = piece;
  const [items] = useTodo(piece);
  const open = left_of(items) - items.filter((i) => i.state === "waiting").length;
  return (
    <div className="flex items-center gap-(--row-gap)">
      <Icon d={ICONS.CHECKS} className="size-5" />Todo
      {waits === 0 && open === 0 ? null : <span className="ms-auto text-sm font-normal text-muted-foreground tabular-nums"><Dots parts={[...(waits === 0 ? [] : [waits + " waiting"]), ...(open === 0 ? [] : [open + " open"])]} /></span>}
    </div>
  );
}

// back: the page went back to it within the list, which then stays
type Named = { no: number; id: string; met: boolean; back: boolean };

const hash_of = (path: string) => /#(.*)$/.exec(path)?.[1] ?? "";

const TOGGLE = "touch-target inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1 rounded-3xl bg-transparent px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 aria-pressed:bg-muted aria-pressed:text-foreground";

// beside: in the panel by the chat, where what waits from elsewhere has its
// place in the chat already
function List({ beside, ...piece }: Piece & { beside: boolean }): ReactNode {
  const { monland, path, waits, visit = { no: 0, back: false, fresh: true } } = piece;
  const [items, send] = useTodo(piece);
  const needs = /[?&]needs=1(?=$|[&#])/.test(path);
  const [named, setNamed] = useState<Named>(() => ({ no: visit.no, id: visit.back ? "" : hash_of(path), met: false, back: false }));
  if (named.no !== visit.no) {
    setNamed({ no: visit.no, id: hash_of(path), met: false, back: visit.back });
  }
  const settled = useSettled(String(waits));
  const landed = useSettled(named.no + " " + named.met);
  const [arrived] = useState(named.id !== "");
  const met = useCallback(() => setNamed((was) => ({ ...was, met: true })), []);
  const lit = items.find((i) => String(i.id) === named.id);
  const leaves = lit !== undefined && paged(lit) && !named.back;
  useLayoutEffect(() => {
    if (leaves) {
      monland.go("/" + named.id, { replace: true });
    }
  }, [leaves, monland, named.id]);
  if (leaves) {
    return null;
  }
  // an older copy of the list can lack the spec the item got since
  if (named.met && visit.fresh && named.id !== "") {
    setNamed({ ...named, id: "" });
  }
  // the user is at something in the list: the page stays
  const stay = () => setNamed((was) => (was.id === "" ? was : { ...was, id: "" }));
  const pick = (to: string) => {
    stay();
    monland.go(to === "needs" ? "?needs=1" : "", { replace: true });
  };
  return (
    <>
      <ToggleGroup className="flex w-fit items-center gap-1 px-5.5 pt-1 pb-2" aria-label="Show" value={[needs ? "needs" : "all"]} onValueChange={([to]) => to !== undefined && pick(to)}>
        <Toggle value="all" className={TOGGLE}>All</Toggle>
        <Toggle value="needs" className={TOGGLE}>Needs you<Badge>{waits}</Badge></Toggle>
      </ToggleGroup>
      {needs || !beside ? <div className="px-5.5 pt-1 pb-3 empty:hidden"><monland.Waits /></div> : null}
      <div onClickCapture={stay} onFocusCapture={stay} className={(needs && !settled) || ((arrived || named.no > 1) && !landed) ? "pointer-events-none" : undefined}>
        <Rows key={needs ? "needs" : "all"} monland={monland} items={items} send={send} needs={needs} named={named.met ? undefined : lit?.id} met={met} />
      </div>
      {needs && waits === 0 ? <Blank>Nothing waits on you.</Blank> : null}
    </>
  );
}

export function Page(piece: Piece): ReactNode {
  const id = item_of(piece.path);
  if (id !== null) {
    return <ItemPage piece={piece} id={id} />;
  }
  return piece.path.startsWith("/") ? <Blank>There is no such page here.</Blank> : (
    <div className="-mx-5.5 -mt-1">
      <List {...piece} beside={false} />
    </div>
  );
}

export function Head(piece: Piece): ReactNode {
  const id = item_of(piece.path);
  return id === null ? <h1>Todo</h1> : <ItemHead piece={piece} id={id} />;
}

export function Lead({ monland, path }: Piece): ReactNode {
  return path.startsWith("/") ? null : <p className="pb-3 text-sm/snug text-balance text-muted-foreground">{monland.mon.name} keeps its plan here, and what you leave for later.</p>;
}

export function Foot(piece: Piece): ReactNode {
  const id = item_of(piece.path);
  return id === null ? null : <ItemFoot piece={piece} id={id} />;
}

export function Panel(piece: Piece): ReactNode {
  return <List key={piece.monland.mon.id} {...piece} beside />;
}

export function Submon(piece: Piece): ReactNode {
  const [items, send] = useTodo(piece);
  const at = items.find((i) => i.state === "doing") ?? items.find((i) => i.state === "open");
  return (
    <Collapsible.Root className="rounded-2xl border border-border">
      <Collapsible.Trigger className="group flex min-h-11 w-full items-center gap-2 px-3.5 text-left text-sm">
        <Icon d={ICONS.CHECKS} className="text-act-ink" />
        <span className="min-w-0 flex-1 truncate">{items.length === 0 ? "Todo" : at === undefined ? "All done" : at.text}</span>
        {items.length === 0 ? null : <Badge>{items.length - left_of(items)}/{items.length}</Badge>}
        <Icon d={ICONS.CARET} className="text-muted-foreground transition-transform group-aria-expanded:rotate-90" />
      </Collapsible.Trigger>
      <Collapsible.Panel className="max-h-[45dvh] overflow-y-auto overscroll-contain border-t border-border pb-1"><Rows monland={piece.monland} items={items} send={send} submon /></Collapsible.Panel>
    </Collapsible.Root>
  );
}
