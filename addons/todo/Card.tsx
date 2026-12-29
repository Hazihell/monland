import { cn } from "cn";
import type { ReactNode } from "react";
import { Icon, ICONS } from "./icons.tsx";
import { READS, spec_stand, type Stand } from "./item.ts";
import { Button } from "./kit.tsx";
import { item_of, useTodo, type Piece } from "./shared.ts";

const PICTURES = 3;

type Standing = { icon: string; tone: string; says: string; more: string };

function standing({ says, asks, unapproved }: Stand): Standing {
  switch (asks) {
    case "line": return { icon: ICONS.HAND, tone: "text-act-ink", says: "Waiting for your yes", more: says };
    case "change": return { icon: ICONS.HAND, tone: "text-act-ink", says, more: "" };
    case null: return unapproved === true ? { icon: ICONS.MISSING, tone: "text-muted-foreground", says: "Not approved", more: says } : { icon: ICONS.DONE, tone: "text-success", says: "Approved", more: says };
  }
}

const inside = (name: string) => (/^\p{Lu}\p{Ll}/u.test(name) ? name[0].toLowerCase() + name.slice(1) : name);

const BOX = "rounded-3xl border border-border bg-popover p-4";

export function SpecCard(piece: Piece): ReactNode {
  const { monland, state, path } = piece;
  const [items] = useTodo(piece);
  const id = item_of(path.replace("#", "/"));
  if (state === null || id === null) {
    return null;
  }
  const item = items.find((i) => i.id === id);
  if (item === undefined) {
    return <p className={cn(BOX, "text-sm text-muted-foreground")}>Todo {id} is gone.</p>;
  }
  const stand = item.spec === undefined ? item.less?.stand ?? null : spec_stand(item.spec, item.state === "done");
  if (stand === null) {
    return null;
  }
  const { icon, tone, says, more } = standing(stand);
  const parts = item.spec?.format?.parts ?? [];
  const pictures = parts.flatMap((p) => p.pictures ?? []).slice(0, PICTURES);
  const names = parts.map((p, k) => (k === 0 ? p.name : inside(p.name))).join(", ");
  return (
    <div role="group" aria-label={item.text} className={BOX}>
      <p className={cn("flex items-center gap-1.5 text-sm font-semibold", tone)}><Icon d={icon} className="size-4.5" />{says}</p>
      <p className="mt-1 line-clamp-3 font-heading text-lg/6 font-bold tracking-[-0.015em] wrap-anywhere"><monland.Markdown line text={item.text} /></p>
      {pictures.length === 0 ? null : <div className="mt-3 grid grid-cols-3 gap-2">{pictures.map((p) => <img key={p.url + p.name} src={p.url} alt="" loading="lazy" decoding="async" className="h-26 w-full rounded-xl border border-border bg-popover object-cover object-top" />)}</div>}
      <p className="mt-2.5 text-sm text-muted-foreground empty:hidden">{[names, more].filter((x) => x !== "").map((x) => x + ".").join(" ")}</p>
      <Button variant={stand.asks === null ? "outline" : "default"} className="mt-3 h-11 w-full" onClick={() => monland.go("/" + id)}>{stand.asks === null ? "Open the spec" : READS[stand.asks]}</Button>
    </div>
  );
}
