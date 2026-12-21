import type { ReactNode } from "react";

export function Dots({ parts }: { parts: ReactNode[] }): ReactNode {
  return <span className="dots">{parts.filter((p) => p !== null && p !== "").map((p, k) => <span key={k}>{k === 0 ? null : <i> · </i>}{p}</span>)}</span>;
}
