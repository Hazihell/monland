import { useEffect, useState } from "react";
import manifest from "./addon.json";
import type { Piece } from "./monland.ts";

export function Menu(): React.ReactNode {
  return (
    <div className="flex items-center gap-(--row-gap)">
      <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5h16v11H9l-5 4z" /></svg>
      {manifest.name}
    </div>
  );
}

export function Page({ monland }: Piece): React.ReactNode {
  const [greeting, setGreeting] = useState("");
  useEffect(() => void monland.call("greeting").then(setGreeting), [monland]);
  return <p className="text-muted-foreground">It greets with <b className="text-foreground">{greeting}</b>.</p>;
}
