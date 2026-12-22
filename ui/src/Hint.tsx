import type { ReactElement, ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./kit/kit.ts";

export function Hint({ text, children }: { text: string; children: ReactElement }): ReactNode {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent className="wrap-anywhere">{text}</TooltipContent>
    </Tooltip>
  );
}
