import { useEffect, useState, type ReactNode } from "react";
import { post } from "../../lib/post.ts";
import { text_of } from "../../lib/json.ts";
import type { AddonId, AddonRow } from "../../protocol/addon.ts";
import { AddonIcon } from "./AddonLink.tsx";
import { api } from "./api.ts";
import { Switch } from "./kit/kit.ts";
import { note } from "./monland.ts";

function from(row: AddonRow): string {
  return row.shipped ? "An addon that comes with Monland" : "An addon from " + (row.dev?.from ?? row.url);
}

export function AddonSwitch({ addon, name, icon, on }: { addon: AddonId; name: string; icon: string | undefined; on: boolean }): ReactNode {
  const [about, setAbout] = useState("");
  const [turning, setTurning] = useState(false);
  useEffect(() => void api("/api/addons").then((got) => {
    const row = got.ok ? got.data.addons.find((x) => x.id === addon) : undefined;
    row !== undefined && setAbout(from(row));
  }), [addon]);
  const turn = async (to: boolean) => {
    setTurning(true);
    const out = await post("/api/addons/" + addon, { do: to ? "on" : "off" });
    setTurning(false);
    out.error === undefined || note(text_of(out.error));
  };
  return (
    <label className="flex cursor-pointer items-center gap-3 pt-2 pb-1">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/12 text-act-ink"><AddonIcon icon={icon} className="size-6" /></span>
      <span className="min-w-0 flex-1 wrap-anywhere"><span className="block font-semibold">{name}</span><span className="block min-h-5 text-sm/5 text-muted-foreground">{about}</span></span>
      <Switch checked={turning ? !on : on} disabled={turning} aria-label={name} onCheckedChange={(to) => void turn(to)} />
    </label>
  );
}
