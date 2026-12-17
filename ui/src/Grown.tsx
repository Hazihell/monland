import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { useEffect, type ReactNode } from "react";
import { tree_hide, tree_show } from "./Tree.ts";
import { MemoryHead } from "./Pages.tsx";

// an agent's memory as it is: what it sees now (view), or all of it as the
// tree of summaries (tree), which Tree.ts draws into this page's elements
export function Grown({ agent, view }: { agent: string; view: boolean }): ReactNode {
  useEffect(() => {
    if (agent !== "") {
      tree_show(view ? "VIEW" : "TREE", agent);
    }
  }, [agent, view]);
  useEffect(() => tree_hide, []);
  return (
    <section className="page">
      <MemoryHead agent={agent} />
      <main id="tree">
        <nav className="levels"><small className="legend" /><button type="button" className="round gl prev" aria-label="Level below"><CaretLeftIcon size={20} weight="bold" /></button><button type="button" className="round gl next" aria-label="Level above"><CaretRightIcon size={20} weight="bold" /></button></nav>
        <section className="view" tabIndex={-1} />
        <section className="bracket" />
      </main>
    </section>
  );
}
