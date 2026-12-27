import { CaretRightIcon, ListChecksIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import type { SpecWaits } from "../../protocol/app.ts";
import { buttonVariants } from "./kit/kit.ts";

export function SpecLine({ mon, id, says, asks }: { mon: string; id: number; says: string; asks: SpecWaits | null }): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
      <span className={cn("flex items-center gap-1.5 tabular-nums", asks === null ? "text-muted-foreground" : "font-semibold text-act-ink")}><ListChecksIcon weight={asks === null ? "regular" : "bold"} className="size-4.5" />Spec, {says}</span>
      {asks === null ? null : <Link to="/m/$mon/todo/$item" params={{ mon, item: String(id) }} className={buttonVariants({ size: "lg" })}>{asks.of === "line" ? "Read and approve" : "Read and answer"}<CaretRightIcon weight="bold" /></Link>}
    </div>
  );
}
