import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { cn } from "cn";
import { useEffect, type ReactNode } from "react";
import type { When } from "./format.ts";
import { FormatEdit, FormatFoot, HEADING, whom_said } from "./FormatEdit.tsx";
import { Icon, ICONS } from "./icons.tsx";
import { Badge, Blank, Button, useWide } from "./kit.tsx";
import { NEW, open_of, SETUP, useCall, useDraft, useSetup, type Listed, type Mon } from "./setup.ts";
import type { Piece } from "./shared.ts";

type Monland = Piece["monland"];

const WHENS: Array<[When, string, string]> = [
  ["every", "For every new feature", "Fixes and small changes go on without one"],
  ["ask", "Only when I ask", "Mons never start one by themselves"],
  ["never", "Never", "Todo stays a plain list"],
];

const LINE = "flex w-full items-center gap-3 border-t border-border text-left";

function Whens({ monland, when }: { monland: Monland; when: When }): ReactNode {
  const call = useCall(monland);
  const { busy } = SETUP.use();
  const pick = async (to: When) => {
    const { why } = await call("when", { when: to });
    why === undefined || monland.note(why);
  };
  return (
    <>
      <h3 id="when" className={HEADING}>When a mon writes a spec</h3>
      <RadioGroup aria-labelledby="when" value={when} disabled={busy} onValueChange={(to) => void pick(to)}>
        {WHENS.map(([is, name, about]) => (
          <label key={is} className={cn(LINE, "min-h-13 cursor-pointer py-2.5")}>
            <Radio.Root value={is} className="flex size-5.5 shrink-0 items-center justify-center rounded-full border-2 border-dim outline-none focus-visible:ring-3 focus-visible:ring-ring/30 data-checked:border-primary"><Radio.Indicator className="size-2.5 rounded-full bg-primary" /></Radio.Root>
            <span className="min-w-0"><span className="block font-medium">{name}</span><span className="block text-sm/5 text-muted-foreground">{about}</span></span>
          </label>
        ))}
      </RadioGroup>
    </>
  );
}

function Formats({ formats, mons, lit, opens }: { formats: Listed[]; mons: Mon[]; lit: string | null; opens: (id: string) => void }): ReactNode {
  return (
    <>
      <h3 className={HEADING}>Spec formats</h3>
      {formats.map(({ shipped, now: { format: f } }) => (
        <button key={f.id} type="button" aria-current={f.id === lit ? "true" : undefined} className={cn(LINE, "min-h-14 py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/30", f.id === lit && "-mx-3 w-[calc(100%+--spacing(6))] rounded-xl border-transparent bg-primary/10 px-3")} onClick={() => opens(f.id)}>
          <span className="min-w-0 flex-1 wrap-anywhere">
            <span className="flex items-center gap-2 font-medium">{f.name}{shipped ? <Badge>Default</Badge> : null}</span>
            <span className="block text-sm/5 text-muted-foreground">{f.parts.map((p) => p.name).join(", ")}{f.mons === "all" ? "" : ". Only " + whom_said(f.mons, mons)}</span>
          </span>
          <Icon d={ICONS.CARET_BOLD} className="size-3.5 text-muted-foreground" />
        </button>
      ))}
      <div className="border-t border-border pt-4"><Button variant="outline" className="h-11 w-full" onClick={() => opens(NEW)}><Icon d={ICONS.PLUS} />New format</Button></div>
    </>
  );
}

// beside the list a format is a step of the same screen, on a phone a screen
// of its own
export function Settings({ monland, path }: Piece): ReactNode {
  const wide = useWide();
  const { known, failed } = SETUP.use();
  useSetup(monland);
  const open = open_of(path);
  useEffect(() => {
    if (!wide && open !== null && !path.startsWith("/")) {
      monland.go("/" + open, { replace: true });
    }
  }, [wide, open, path, monland]);
  if (known === null) {
    return failed === "" ? null : <Blank>{failed}</Blank>;
  }
  if (!wide && open !== null) {
    return <FormatEdit key={open} monland={monland} id={open} />;
  }
  const lit = wide ? open ?? known.formats[0].now.format.id : null;
  const opens = (id: string) => monland.go(wide && !path.startsWith("/") ? "?open=" + id : "/" + id, { replace: wide });
  const list = (
    <div>
      <monland.Switch />
      <Whens monland={monland} when={known.when} />
      <Formats formats={known.formats} mons={known.mons} lit={lit} opens={opens} />
    </div>
  );
  return lit === null ? list : (
    <div className="grid grid-cols-2 items-start gap-14">
      {list}
      <div className="rounded-3xl border border-border bg-background/60 p-6 pt-3">
        <FormatEdit key={lit} monland={monland} id={lit} />
        <div className="pt-4"><FormatFoot monland={monland} id={lit} opens={(id) => opens(id ?? known.formats[0].now.format.id)} /></div>
      </div>
    </div>
  );
}

export function SettingsHead({ path }: Piece): ReactNode {
  const wide = useWide();
  const open = open_of(path);
  const { at } = useDraft(open ?? "");
  return <h1>{wide || open === null ? "Todo" : at?.now.format.name ?? (open === NEW ? "New format" : "")}</h1>;
}

export function SettingsFoot({ monland, path }: Piece): ReactNode {
  const wide = useWide();
  const open = open_of(path);
  return wide || open === null ? null : (
    <footer className="-mx-5.5 border-t border-border px-5.5 py-3">
      <FormatFoot monland={monland} id={open} opens={(id) => monland.go(id === null ? "" : "/" + id, id === null ? { back: true } : { replace: true })} />
    </footer>
  );
}
