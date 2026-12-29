import { CaretRightIcon, TerminalWindowIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { uses } from "../../lib/figures.ts";
import { type Group, tree } from "../../lib/tree.ts";
import type { SubmonRow } from "../../protocol/app.ts";
import { Dots } from "./Dots.tsx";
import { Down, EndedOf, type Open } from "./Ended.tsx";
import { useFold } from "./folds.ts";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./kit/kit.ts";
import { ran, useRunning, type Row } from "./running.ts";
import { led_by, SubmonFace, submon_live, useNow } from "./Submons.tsx";
import { CommandRow, Itself } from "./Tree.tsx";

// it gives way first in a low window, so the log and the message box under it stay in sight
const PART = "max-h-[40dvh] min-h-0 overflow-y-auto overscroll-contain";

const n_of = (n: number, what: string) => (n === 0 ? null : n + " " + what + (n === 1 ? "" : "s"));

export function SubmonUse({ mon, w, submons }: { mon: SubmonRow["mon"]; w: SubmonRow; submons: SubmonRow[] }): ReactNode {
  const led = led_by(submons, w);
  const { page, rows, again } = useRunning(mon, [w, ...led]);
  const [fold, turn] = useFold(w.id);
  const now = useNow(rows.some((row) => !ran(row)));
  if (page === null) {
    return null;
  }
  const mine = [w, ...led];
  const at: Group<Row> | undefined = tree(page.shares, rows, [{ id: mon, submons }]).mons[0].submons.flatMap((s) => [s, ...s.submons]).find((s) => s.id === w.id);
  const running = rows.filter((row) => !ran(row) && mine.some((x) => x.id === row.submon)).length;
  const count = page.counts.find((c) => c.submon === w.id);
  const open: Open = (command) => ({ to: "/m/$mon/running/$command", params: { mon, command } });
  const ended = count === undefined ? null : <EndedOf mon={mon} submon={w.id} count={count} since={page.midnight} open={open} />;
  const said = [n_of(led.filter(submon_live).length, "submon"), n_of(running, "command"), ...(at === undefined || at.uses === null ? [] : uses(at.uses))].filter((x) => x !== null);
  if (at === undefined || (said.length === 0 && ended === null)) {
    return null;
  }
  return (
    <section className="mx-[calc(var(--gut)+1.375rem)] mb-2 flex min-h-11.5 shrink-999 flex-col rounded-2xl border border-border" aria-label="What it runs">
      {said.length === 0 ? <div className={cn("px-1.5", PART)}>{ended}</div> : (
        <Collapsible open={fold === "open"} onOpenChange={turn} className="flex min-h-0 flex-col">
          <CollapsibleTrigger className="group flex min-h-11 w-full shrink-0 items-center gap-2 px-3.5 text-start text-sm tabular-nums">
            <TerminalWindowIcon className="size-4 shrink-0 text-act-ink" />
            <span className="min-w-0 flex-1"><Dots parts={said} /></span>
            <Down />
          </CollapsibleTrigger>
          <CollapsibleContent className={cn("border-t border-border px-1.5 py-1", PART)}>
            {led.flatMap((x) => {
              const its = at.submons.find((s) => s.id === x.id);
              return its === undefined || (!submon_live(x) && its.uses === null && its.commands.every(ran)) ? [] : [(
                <Link key={x.id} to="/m/$mon/s/$submon" params={{ mon, submon: x.id }} className="flex min-h-13 items-center gap-3 px-2 py-1">
                  <SubmonFace w={x} size={28} />
                  <span className="min-w-0 flex-1"><span className="block font-medium wrap-anywhere">{x.name}</span><span className="block text-sm text-muted-foreground tabular-nums"><Dots parts={[n_of(its.commands.filter((row) => !ran(row)).length, "command"), ...(its.uses === null ? [] : uses(its.uses))]} /></span></span>
                  <span className="grid size-8 shrink-0 place-items-center text-dim"><CaretRightIcon size={16} /></span>
                </Link>
              )];
            })}
            {at.commands.map((row) => <CommandRow key={row.id} row={row} now={now} inset open={open} again={again} />)}
            {at.rest === null ? null : <Itself name={w.name} use={at.rest} />}
            {ended === null ? null : <div className="border-t border-border">{ended}</div>}
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  );
}
