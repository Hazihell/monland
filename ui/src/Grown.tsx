import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { useEffect, type ReactNode } from "react";
import { Button } from "./kit/kit.ts";
import { tree_hide, tree_show } from "./tree.ts";
import { MemoryHead } from "./Pages.tsx";

// a mon's memory as it is: what it sees now (view), or all of it as the
// tree of summaries (tree), which tree.ts draws into this page's elements
export function Grown({ mon, view }: { mon: string; view: boolean }): ReactNode {
  useEffect(() => {
    if (mon !== "") {
      tree_show(view ? "VIEW" : "TREE", mon);
    }
  }, [mon, view]);
  useEffect(() => tree_hide, []);
  return (
    <section className="page">
      <MemoryHead mon={mon} at={view ? "view" : "tree"} />
      <main id="tree">
        <nav className="levels"><small className="legend" /><Button variant="outline" size="icon-lg" className="prev" aria-label="Level below"><CaretLeftIcon weight="bold" /></Button><Button variant="outline" size="icon-lg" className="next" aria-label="Level above"><CaretRightIcon weight="bold" /></Button></nav>
        <section className="view" tabIndex={-1} />
        <section className="bracket" />
      </main>
    </section>
  );
}
