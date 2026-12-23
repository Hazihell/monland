import type { ReactNode } from "react";

export function Piece({ name, children }: { name: string; children: ReactNode }): ReactNode {
  return (
    <section id={name} className="flex min-w-0 flex-col gap-3" aria-labelledby={name + "-name"}>
      <h2 id={name + "-name"} className="font-mono text-xs text-muted-foreground">{name}</h2>
      {children}
    </section>
  );
}

export function Line({ children }: { children: ReactNode }): ReactNode {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}
