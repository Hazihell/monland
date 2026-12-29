import { cn } from "cn";
import type { ReactNode } from "react";

// oneLine: without the parts that don't fit on it
export function Dots({ parts, oneLine = false }: { parts: ReactNode[]; oneLine?: boolean }): ReactNode {
  return (
    <span className={cn("-ms-[1em] flex flex-wrap items-baseline [clip-path:inset(0_0_0_1em)] *:min-w-0 *:first:ps-[1em]", oneLine && "h-[1lh] overflow-hidden")}>
      {parts.filter((p) => p !== null && p !== "").map((p, k) => <span key={k}>{k === 0 ? null : <i className="inline-block w-[1em] text-center not-italic"> · </i>}{p}</span>)}
    </span>
  );
}
