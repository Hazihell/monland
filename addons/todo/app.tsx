import { Collapsible } from "@base-ui/react/collapsible";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useCallback, useLayoutEffect, useState, type ReactNode } from "react";
import { History } from "./History.tsx";
import { Icon, ICONS } from "./icons.tsx";
import { ItemFoot, ItemHead, ItemPage } from "./ItemPage.tsx";
import type { Shown } from "./item.ts";
import { Badge, Blank, Dots, No, useSettled } from "./kit.tsx";
import { is_history, item_of, item_path, list_path, only_in, type Only } from "./lists.ts";
import { OVER, Rows, StateMark } from "./Rows.tsx";
import { done_in, task_in, useTodo, type Piece } from "./shared.ts";

export { SpecCard as Card } from "./Card.tsx";
export { list_of as beside } from "./lists.ts";
export { Settings, SettingsFoot, SettingsHead } from "./Settings.tsx";

const paged = (i: Shown) => i.spec !== undefined || i.files !== undefined || i.note !== undefined || i.less !== undefined;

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

// the mons whose list by the chat shows what to check, there again on the way
// back from a task: the chat's address tells only what needs the owner
const CHECKS = new Set<string>();

// panel: by the chat, where what waits from elsewhere has its place in the
// chat already
function List({ panel, ...piece }: Piece & { panel: boolean }): ReactNode {
  const { monland, state, path, waits, open, visit = { no: 0, back: false, fresh: true } } = piece;
  const [items, send] = useTodo(piece);
  const check = items.filter((i) => i.state === "check").length;
  const [checks, setChecks] = useState(() => check > 0 && CHECKS.has(monland.mon.id));
  const only = only_in(path) ?? (panel && checks ? "check" : null);
  const [named, setNamed] = useState<Named>(() => ({ no: visit.no, id: visit.back ? "" : hash_of(path), met: false, back: false }));
  if (named.no !== visit.no) {
    setNamed({ no: visit.no, id: hash_of(path), met: false, back: visit.back });
  }
  const settled = useSettled(String(waits));
  const landed = useSettled(named.no + " " + named.met);
  const [arrived] = useState(named.id !== "");
  const met = useCallback(() => setNamed((was) => ({ ...was, met: true })), []);
  const lit = items.find((i) => String(i.id) === named.id);
  // one the list doesn't have was done long ago, or is gone: its page says so
  const apart = lit === undefined ? visit.fresh && /^\d+$/.test(named.id) : paged(lit) || lit.state === "done";
  const leaves = apart && !named.back && hash_of(path) === named.id;
  useLayoutEffect(() => {
    if (leaves) {
      monland.go(item_path(Number(named.id), path), { replace: true });
    }
  }, [leaves, monland, named.id, path]);
  if (leaves) {
    return null;
  }
  // an older copy of the list can lack the spec the item got since
  if (named.met && visit.fresh && named.id !== "") {
    setNamed({ ...named, id: "" });
  }
  // the user is at something in the list: the page stays
  const stay = () => setNamed((was) => (was.id === "" ? was : { ...was, id: "" }));
  const pick = (to: Only) => {
    stay();
    setChecks(to === "check");
    to === "check" ? CHECKS.add(monland.mon.id) : CHECKS.delete(monland.mon.id);
    monland.go(list_path(panel && to === "check" ? null : to), { replace: true });
  };
  return (
    <>
      <ToggleGroup className="flex w-fit items-center gap-1 px-5.5 pt-1 pb-2" aria-label="Show" value={[only ?? "all"]} onValueChange={([to]) => to !== undefined && pick(to === "all" ? null : to)}>
        <Toggle value="all" className={TOGGLE}>All</Toggle>
        <Toggle value="waiting" className={TOGGLE}>Needs you<Badge>{waits}</Badge></Toggle>
        <Toggle value="check" className={TOGGLE}>To check<Badge>{check}</Badge></Toggle>
      </ToggleGroup>
      {only === "waiting" || !panel ? <div className="px-5.5 pt-1 pb-3 empty:hidden"><monland.Waits /></div> : null}
      <div onClickCapture={stay} onFocusCapture={stay} className={(only !== null && !settled) || ((arrived || named.no > 1) && !landed) ? "pointer-events-none" : undefined}>
        <Rows key={only} monland={monland} items={items} send={send} only={only} list={path} on={open === undefined ? null : item_of(open)} past={done_in(state)} named={named.met ? undefined : lit?.id} met={met} />
      </div>
      {only === "waiting" && waits === 0 ? <Blank>Nothing waits on you.</Blank> : only === "check" && check === 0 ? <Blank>Nothing to check.</Blank> : null}
    </>
  );
}

export function Page(piece: Piece): ReactNode {
  const id = item_of(piece.path);
  if (id !== null) {
    return <ItemPage piece={piece} id={id} />;
  }
  if (is_history(piece.path)) {
    return <History piece={piece} />;
  }
  return piece.path.startsWith("/") ? <Blank>There is no such page here.</Blank> : (
    <div className="-mx-5.5 -mt-1">
      <List {...piece} panel={false} />
    </div>
  );
}

export function Head(piece: Piece): ReactNode {
  const id = item_of(piece.path);
  return id === null ? <h1>{is_history(piece.path) ? "History" : "Todo"}</h1> : <ItemHead piece={piece} id={id} />;
}

export function Lead({ monland, path }: Piece): ReactNode {
  return path.startsWith("/") ? null : <p className="pb-3 text-sm/snug text-balance text-muted-foreground">{monland.mon.name} keeps its plan here, and what you leave for later.</p>;
}

export function Foot(piece: Piece): ReactNode {
  const id = item_of(piece.path);
  return id === null ? null : <ItemFoot piece={piece} id={id} />;
}

export function Panel(piece: Piece): ReactNode {
  return <List key={piece.monland.mon.id} {...piece} panel />;
}

export function Submon(piece: Piece): ReactNode {
  const [items, send] = useTodo(piece);
  const at = items.find((i) => i.state === "doing") ?? items.find((i) => i.state === "open");
  const task = task_in(piece.state);
  return (
    <Collapsible.Root className="rounded-2xl border border-border">
      {task === null ? null : (
        <div className="relative flex min-h-13 items-center gap-2.5 border-b border-border px-3.5 py-2">
          <StateMark state={task.state} />
          <span className="min-w-0 flex-1 font-semibold text-pretty wrap-anywhere"><piece.monland.Markdown line text={task.text} /><No id={task.id} /></span>
          <Icon d={ICONS.CARET} className="text-muted-foreground" />
          <button type="button" className={OVER} aria-label={"Open its task: " + task.text} onClick={() => piece.monland.go(item_path(task.id, ""))} />
        </div>
      )}
      <Collapsible.Trigger className="group flex min-h-11 w-full items-center gap-2 px-3.5 py-2 text-left text-sm">
        <Icon d={ICONS.CHECKS} className="text-act-ink" />
        <span className="min-w-0 flex-1 text-pretty wrap-anywhere">{items.length === 0 ? "Todo" : at === undefined ? "All done" : at.text}</span>
        {items.length === 0 ? null : <Badge>{items.length - left_of(items)}/{items.length}</Badge>}
        <Icon d={ICONS.CARET} className="text-muted-foreground transition-transform group-aria-expanded:rotate-90" />
      </Collapsible.Trigger>
      <Collapsible.Panel className="max-h-[45dvh] overflow-y-auto overscroll-contain border-t border-border pb-1"><Rows monland={piece.monland} items={items} send={send} submon /></Collapsible.Panel>
    </Collapsible.Root>
  );
}
