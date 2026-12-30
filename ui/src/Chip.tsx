import { ArrowClockwiseIcon, FileIcon, LightningIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useRef, type ReactNode } from "react";
import type { Chip as Chipped } from "../../lib/chip.ts";
import { AddonIcon, To, useAt } from "./AddonLink.tsx";
import { Face } from "./Avatar.tsx";
import type { Held } from "./draft.ts";
import { Hint } from "./Hint.tsx";
import { AttachmentTrigger } from "./kit/kit.ts";
import { useMonland } from "./monland.ts";
import { useSize } from "./size.ts";
import { submon_seed, useSubmons } from "./Submons.tsx";
import { viewer_open } from "./Viewer.tsx";

const BOX = "inline-flex h-6 overflow-hidden align-middle focus-visible:outline-current";
const LOOK = cn(BOX, "mx-px max-w-[min(14rem,80cqi-5rem)] items-center gap-1.5 rounded-3xl bg-act/14 px-2 text-[0.853em]/6 font-medium whitespace-nowrap no-underline [&_svg]:size-3.75 [&_svg]:shrink-0 [&_svg]:text-act-ink group-data-[variant=default]/bubble:bg-primary-foreground/20 group-data-[variant=default]/bubble:[&_svg]:text-inherit");
const SHOT = cn(BOX, "static mx-0.5 w-10 cursor-zoom-in rounded-md focus-visible:outline-2 focus-visible:outline-solid ring-1 ring-foreground/20 group-data-[variant=default]/bubble:ring-2 group-data-[variant=default]/bubble:ring-primary-foreground/70");

type Of = { chip: Chipped };

function Icon({ chip: { $, to } }: Of): ReactNode {
  const id = to.split("/").pop() ?? "";
  const picture = useMonland((s) => s.team.find((m) => m.id === id)?.picture ?? "");
  const piece = useAt(to)?.piece;
  switch ($) {
    case "mon":
    case "submon": {
      return <span className="-ms-0.5 inline-flex"><Face picture={$ === "mon" ? picture : ""} id={$ === "mon" ? id : submon_seed(id)} size={18} /></span>;
    }
    case "skill": {
      return <LightningIcon weight="fill" />;
    }
    case "link": {
      return <AddonIcon icon={piece?.icon} bold />;
    }
    default: {
      return <FileIcon weight="bold" />;
    }
  }
}

function Leads({ chip }: Of): ReactNode {
  return <Hint text={chip.label}><To to={chip.to} className={LOOK}><Icon chip={chip} /><span className="truncate">{chip.label}</span></To></Hint>;
}

function Shot({ chip: { to, label } }: Of): ReactNode {
  const img = useRef<HTMLImageElement>(null);
  return (
    <Hint text={label}>
      <AttachmentTrigger className={SHOT} aria-label={label} onClick={() => img.current !== null && viewer_open(img.current)}>
        <img ref={img} data-picture src={to} alt={label} loading="lazy" className="size-full object-cover object-top" />
      </AttachmentTrigger>
    </Hint>
  );
}

function Stored({ chip }: Of): ReactNode {
  const { to, label } = chip;
  const size = useSize(to);
  return <Hint text={size === "" ? label : label + " · " + size}><a href={to} download={label} className={LOOK}><Icon chip={chip} /><span className="truncate">{label}</span></a></Hint>;
}

function Mon({ chip, plain }: Of & { plain: ReactNode }): ReactNode {
  return useMonland((s) => s.team.some((m) => "/m/" + m.id === chip.to)) ? <Leads chip={chip} /> : plain;
}

function Submon({ chip, plain }: Of & { plain: ReactNode }): ReactNode {
  const [, , mon, , id] = chip.to.split("/");
  return useSubmons(mon).some((w) => w.id === id && w.name === chip.label) ? <Leads chip={chip} /> : plain;
}

function Page({ chip, plain }: Of & { plain: ReactNode }): ReactNode {
  return useAt(chip.to) === null ? plain : <Leads chip={chip} />;
}

export function Chip({ chip, plain }: Of & { plain: ReactNode }): ReactNode {
  switch (chip.$) {
    case "picture": {
      return <Shot chip={chip} />;
    }
    case "file": {
      return <Stored chip={chip} />;
    }
    case "link": {
      return <Page chip={chip} plain={plain} />;
    }
    case "mon": {
      return <Mon chip={chip} plain={plain} />;
    }
    case "submon": {
      return <Submon chip={chip} plain={plain} />;
    }
    case "skill": {
      return <span className={LOOK}><Icon chip={chip} /><span className="truncate">{chip.label}</span></span>;
    }
  }
}

const HELD = "pointer-events-auto absolute inset-x-px top-1/2 bottom-auto -translate-y-1/2 text-foreground outline-current focus-visible:outline-2 focus-visible:outline-solid";

// press: with the picture it shows, if any
export function BoxChip({ chip, src, on, press }: { chip: Held; src: string; on: boolean; press: (img: HTMLImageElement | null) => void }): ReactNode {
  const img = useRef<HTMLImageElement>(null);
  const { label, up } = chip;
  const picture = chip.$ === "picture";
  const failed = up?.$ === "failed";
  const going = up?.$ === "going";
  return (
    <Hint text={failed ? label + " didn't upload" : label}>
      <AttachmentTrigger className={cn(picture ? SHOT : LOOK, HELD, picture ? "absolute left-1/2 mx-0 w-10 -translate-x-1/2" : "mx-0 max-w-none", picture && failed && "flex cursor-pointer items-center justify-center", failed && "bg-bad/16 text-bad ring-0 [&_svg]:size-3.75 [&_svg]:text-bad", on && "ring-2 ring-act")} aria-label={failed ? "Try " + label + " again" : picture ? "Open " + label : label} aria-busy={going} onClick={() => press(img.current)}>
        {failed ? <ArrowClockwiseIcon weight="bold" /> : picture ? <img ref={img} src={src} alt={label} className={cn("size-full object-cover object-top", going && "opacity-60")} /> : <Icon chip={chip} />}
        {picture ? null : <span className={cn("truncate", going && "text-muted-foreground")}>{label}</span>}
        {going ? <span data-part className="absolute inset-x-0 bottom-0 h-0.75 origin-left bg-act" style={{ scale: up.part + " 1" }} /> : null}
      </AttachmentTrigger>
    </Hint>
  );
}
