import { cn } from "cn";
import { useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "./kit/kit.ts";
import { useStill } from "./settled.ts";

type Answer = Pick<ComponentProps<typeof Button>, "variant" | "type"> & { id: string; label: string; act: () => void };

// a card's buttons, which take a press only where they have stood still
export function Answers({ all, off = false, className, size, button }: { all: Answer[]; off?: boolean; className?: string; size?: "lg"; button?: string }): ReactNode {
  const [row, setRow] = useState<HTMLElement | null>(null);
  const { awake, still } = useStill(row);
  return (
    <div ref={setRow} className={cn("flex flex-wrap gap-2", className)}>
      {all.map(({ id, label, act, ...look }) => <Button key={id} {...look} size={size} className={cn("data-disabled:opacity-50", button)} disabled={off || !awake} focusableWhenDisabled onClick={() => still() && act()}>{label}</Button>)}
    </div>
  );
}
