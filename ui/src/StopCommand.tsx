import type { ReactElement, ReactNode } from "react";
import { text_of } from "../../lib/json.ts";
import { post } from "../../lib/post.ts";
import { Ask } from "./Ask.tsx";
import { note, useMonland } from "./monland.ts";
import type { Row } from "../../lib/tree.ts";
import { waiting } from "./running.ts";

export function StopCommand({ row, stopped, children }: { row: Row; stopped: () => Promise<void>; children: ReactElement }): ReactNode {
  const mon = useMonland((s) => s.team.find((m) => m.id === row.mon)?.name ?? "its mon");
  const stop = async () => {
    const out = await post("/api/running/" + encodeURIComponent(row.id) + "/stop", {});
    if (out.ok !== true) {
      note(text_of(out.error, "It couldn't be stopped."));
    }
    void stopped();
    return true;
  };
  return <Ask hint="Stop" title={"Stop " + row.name + "?"} about={(waiting(row) ? "It leaves the line and never starts, and " : "It ends at once, with all it started, and ") + (row.submon_name ?? mon) + " is told that you stopped it."} verb="Stop" no={waiting(row) ? "Let it wait" : "Let it run"} yes={stop}>{children}</Ask>;
}
