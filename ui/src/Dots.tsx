import { cn } from "cn";
import type { ReactNode } from "react";

// parts with a dot between two on one line; one: all on one, its last cut short
export function Dots({ parts, one = false }: { parts: ReactNode[]; one?: boolean }): ReactNode {
  return (
    <span className={cn("-ms-[1em] flex items-baseline [clip-path:inset(0_0_0_1em)] *:min-w-0 *:first:ps-[1em]", one ? "*:shrink-0 *:last:shrink *:last:truncate" : "flex-wrap")}>
      {parts.filter((p) => p !== null && p !== "").map((p, k) => <span key={k}>{k === 0 ? null : <i className="inline-block w-[1em] text-center not-italic"> · </i>}{p}</span>)}
    </span>
  );
}
