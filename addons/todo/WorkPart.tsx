import { Collapsible } from "@base-ui/react/collapsible";
import { cn } from "cn";
import { useState, type ReactNode } from "react";
import { lasted, near_time } from "./dates.ts";
import { Icon, ICONS } from "./icons.tsx";
import { useNow } from "./kit.tsx";
import { OVER } from "./Rows.tsx";
import type { Piece } from "./shared.ts";
import { at_work, by_lead, is_running, shown_of, type Work } from "./work.ts";

type Monland = Piece["monland"];

export function WorkLine({ monland, work }: { monland: Monland; work: Work[] }): ReactNode {
  const now = useNow();
  const [first, ...more] = at_work(work);
  if (first === undefined) {
    return <>Nothing runs</>;
  }
  if (first.status === "failed") {
    return <span className="font-medium text-destructive">{first.role} failed {near_time(first.since)}, nothing else runs</span>;
  }
  return <><monland.Face submon={first.submon} size={18} /><span>{first.role}, {lasted(now - first.since)}{more.length === 0 ? null : " and " + more.length + " more"}</span></>;
}

const IS: Record<Work["status"], { word: string; tone: string }> = {
  running: { word: "Running", tone: "text-act-ink" },
  done: { word: "Done", tone: "text-success" },
  failed: { word: "Failed", tone: "text-destructive" },
  stopped: { word: "Stopped", tone: "text-muted-foreground" },
};

function Part({ monland, work, now }: { monland: Monland; work: Work; now: number }): ReactNode {
  const { submon, role, status, line, ok, says, from, since, spent, under } = work;
  const { word, tone } = line === undefined ? IS[status] : { word: line, tone: ok === true ? IS.done.tone : IS.failed.tone };
  const when = is_running(work) ? lasted(now - since) : near_time(from) + ", " + lasted(spent);
  return (
    <div className={cn("relative flex items-start gap-3 py-3", under !== undefined && "ms-10")}>
      <monland.Face submon={submon} size={32} />
      <div className="min-w-0 flex-1 wrap-anywhere">
        <p className="flex flex-wrap items-baseline gap-x-2"><b className="font-semibold">{role}</b><span className={cn("font-medium", tone)}>{word}</span><span className="ms-auto text-sm text-muted-foreground tabular-nums">{when.replace(/^at /, "")}</span></p>
        {says === undefined ? null : <p className="text-sm text-pretty text-muted-foreground"><monland.Markdown line text={says} /></p>}
      </div>
      <Icon d={ICONS.CARET} className="mt-1.5 text-dim" />
      <button type="button" className={OVER} aria-label={"Open: " + role + ", " + word} onClick={() => monland.open({ mon: monland.mon.id, submon })} />
    </div>
  );
}

export function WorkPart({ monland, work, over }: { monland: Monland; work: Work[]; over: boolean }): ReactNode {
  const now = useNow();
  const [all, setAll] = useState(false);
  const rows = by_lead(work);
  const { earlier, shown } = shown_of(rows);
  const parts = (
    <div className="divide-y divide-border">
      {all || earlier === 0 ? null : <button type="button" className="flex min-h-11 w-full items-center text-sm text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/30" onClick={() => setAll(true)}>{earlier} earlier</button>}
      {(all ? rows : shown).map((w) => <Part key={w.submon} monland={monland} work={w} now={now} />)}
    </div>
  );
  return over ? <Fold name="Work" end={work.length + (work.length === 1 ? " submon" : " submons")}>{parts}</Fold> : (
    <section className="mt-7">
      <h2 className="text-xl font-bold tracking-[-0.015em]">Work</h2>
      <div className="mt-1.5">{parts}</div>
    </section>
  );
}

const FOLD = "flex min-h-12 w-full items-center gap-3 text-left font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/30";

export function Fold({ name, end, open = false, children }: { name: string; end: string; open?: boolean; children: ReactNode }): ReactNode {
  return (
    <Collapsible.Root defaultOpen={open}>
      <Collapsible.Trigger className={cn("group", FOLD)}>
        <span className="min-w-0 flex-1">{name}</span>
        <span className="text-sm font-normal text-muted-foreground tabular-nums">{end}</span>
        <Icon d={ICONS.CARET} className="text-dim transition-transform group-aria-expanded:rotate-90" />
      </Collapsible.Trigger>
      <Collapsible.Panel className="pb-3.5">{children}</Collapsible.Panel>
    </Collapsible.Root>
  );
}

export function LinkRow({ monland, name, url }: { monland: Monland; name: string; url: string }): ReactNode {
  return url.startsWith("/") ? <div className={FOLD}><monland.Markdown line text={"[" + name.replace(/[[\]\\]/g, "\\$&") + "](" + url + ")"} /></div> : (
    <a href={url} target="_blank" rel="noopener" className={FOLD}><span className="min-w-0 flex-1 wrap-anywhere">{name}</span><Icon d={ICONS.OUT} className="text-dim" /></a>
  );
}
