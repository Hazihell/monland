import { cn } from "cn";
import type { ReactNode } from "react";
import type { Figures } from "../../lib/figures.ts";

export const FIGURES = [["temp", "Temp", " °C"], ["cpu", "CPU", "%"], ["memory", "RAM", "%"], ["disk", "Disk", "%"]] as const;

export function PcFigure({ of: [key, label, unit], all }: { of: (typeof FIGURES)[number]; all: Figures | null }): ReactNode {
  const figure = all?.[key];
  return (
    <span>
      <span className={cn("block font-semibold whitespace-nowrap tabular-nums", figure?.hot === true && "text-destructive")}>{figure == null ? "–" : figure.n + unit}</span>
      <span className="block text-xs/tight font-normal text-muted-foreground">{label}</span>
    </span>
  );
}
