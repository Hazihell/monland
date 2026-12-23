import type { ReactNode } from "react";
import { Empty, EmptyDescription } from "./kit/kit.ts";

export function Blank({ children }: { children: string }): ReactNode {
  return <Empty className="flex-none p-6"><EmptyDescription className="max-w-72 text-base text-foreground in-[.panel]:text-sm">{children}</EmptyDescription></Empty>;
}
