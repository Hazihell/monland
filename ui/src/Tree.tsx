import { CaretRightIcon, StopIcon, TerminalWindowIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { lasted, uses } from "../../lib/figures.ts";
import { clock } from "../../lib/time.ts";
import type { Uses } from "../../protocol/command.ts";
import { Dots } from "./Dots.tsx";
import type { Open } from "./Ended.tsx";
import { Button } from "./kit/kit.ts";
import { ending, ran, type Row } from "./running.ts";
import { useSteady } from "./steady.ts";
import { StopCommand } from "./StopCommand.tsx";

export function CommandRow({ row, now, who, inset = false, open, on = false, again }: { row: Row; now: number; who?: string; inset?: boolean; open: Open; on?: boolean; again: () => Promise<void> }): ReactNode {
  const over = ran(row);
  const end = over ? ending(row, now) : null;
  const place = row.device === "" ? null : "on " + row.device;
  const parts = over
    ? [end === null ? null : <span className={end.bad ? "font-semibold text-destructive" : undefined}>{end.said}</span>, who, clock(row.at, now), row.how.$ === "cut" ? null : "took " + lasted(row.at - row.since), place]
    : [who, lasted(now - row.since), ...(row.use === null ? [] : uses(row.use)), row.away === true ? row.device + " is offline" : place];
  const box = useSteady(over);
  return (
    <div ref={box} className={cn("flex items-start gap-2 rounded-2xl", inset ? "px-2" : "mx-1.5 px-4", on && "bg-muted")}>
      <Link {...open(row.id)} aria-current={on ? "page" : undefined} className="flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-2xl py-2">
        <span className={cn("grid shrink-0 place-items-center pt-0.5 text-dim", inset ? "w-7" : "w-8")}><TerminalWindowIcon size={20} /></span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium wrap-anywhere in-[.panel]:text-sm">{row.name}</span>
          <span className="block text-sm text-muted-foreground tabular-nums"><Dots parts={parts.filter((part) => part !== undefined)} /></span>
          {row.last === undefined ? null : <span className={cn("block truncate font-mono text-xs/5", row.last === "" && "text-muted-foreground")}>{row.last === "" ? "No output yet" : row.last}</span>}
        </span>
        {over ? <span className="grid size-8 shrink-0 place-items-center self-center text-dim"><CaretRightIcon size={16} /></span> : null}
      </Link>
      {over ? null : <StopCommand row={row} stopped={again}><Button variant="outline" size="icon-lg" className="my-1.5 size-11 shrink-0 in-[.offline]:opacity-45" aria-label={"Stop " + row.name}><StopIcon weight="fill" /></Button></StopCommand>}
    </div>
  );
}

export function Itself({ name, use }: { name: string; use: Uses }): ReactNode {
  return <p className="flex min-h-11 items-center ps-12 pe-2 text-sm text-muted-foreground tabular-nums"><Dots parts={[name + " itself", ...uses(use)]} /></p>;
}
