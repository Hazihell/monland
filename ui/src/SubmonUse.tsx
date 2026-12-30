import { TerminalWindowIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import type { ReactNode } from "react";
import { uses } from "../../lib/figures.ts";
import { going, going_said } from "../../lib/tree.ts";
import type { SubmonRow } from "../../protocol/app.ts";
import { Dots } from "./Dots.tsx";
import { Down, EndedOf, type Open, Still } from "./Ended.tsx";
import { useFold } from "./folds.ts";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./kit/kit.ts";
import { drawn_in, useLook } from "./look.ts";
import type { Runs } from "./running.ts";
import { Inside } from "./Tree.tsx";

// it gives way first in a low window, so the log and the message box under it stay in sight
const PART = "max-h-[40dvh] min-h-0 overflow-y-auto overscroll-contain";

export function SubmonUse({ w, runs }: { w: SubmonRow; runs: Runs }): ReactNode {
  const seen = useLook(runs);
  const [fold, turn] = useFold(w.id);
  const { page, again } = runs;
  if (page === null) {
    return null;
  }
  const group = seen.all.mons.flatMap((m) => m.submons.flatMap((s) => [s, ...s.submons])).find((s) => s.id === w.id);
  const count = page.counts.find((c) => c.submon === w.id);
  const open: Open = (command) => ({ to: "/m/$mon/running/$command", params: { mon: w.mon, command } });
  const ended = count === undefined ? null : <EndedOf mon={w.mon} submon={w.id} count={count} since={page.midnight} open={open} />;
  const said = group === undefined ? [] : [going_said(going(group)), ...(group.uses === null ? [] : uses(group.uses))].filter((x) => x !== "");
  if (said.length === 0 && ended === null) {
    return null;
  }
  return (
    <section className="mx-[calc(var(--gut)+1.375rem)] mb-2 flex min-h-11.5 shrink-999 flex-col rounded-2xl border border-border" aria-label="What it runs">
      {group === undefined || said.length === 0 ? <div className={cn("px-1.5", PART)}>{ended}</div> : (
        <Collapsible open={fold === "open"} onOpenChange={(to) => { to ? seen.opened(group) : seen.let_go(group); turn(to); }} className="flex min-h-0 flex-col">
          <CollapsibleTrigger className="group flex min-h-11 w-full shrink-0 items-center gap-2 px-3.5 text-start text-sm tabular-nums">
            <TerminalWindowIcon className="size-4 shrink-0 text-act-ink" />
            <span className="min-w-0 flex-1"><Dots parts={said} /></span>
            <Down />
          </CollapsibleTrigger>
          <CollapsibleContent className={cn("border-t border-border px-1.5 py-1", PART)}>
            <Still at={drawn_in(group, seen)} by_hand={seen.folds}>
              <Inside group={group} name={w.name} drawn={{ seen, open, on: undefined, again }} inset />
              {ended === null ? null : <div className="border-t border-border">{ended}</div>}
            </Still>
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  );
}
