import { FileIcon, LightningIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useRef, type ReactNode } from "react";
import type { Chip as Chipped } from "../../lib/chip.ts";
import { AddonIcon, To, useAt } from "./AddonLink.tsx";
import { Face } from "./Avatar.tsx";
import { Hint } from "./Hint.tsx";
import { AttachmentTrigger } from "./kit/kit.ts";
import { useMonland } from "./monland.ts";
import { useSize } from "./size.ts";
import { submon_seed } from "./Submons.tsx";
import { viewer_open } from "./Viewer.tsx";

const BOX = "inline-flex h-6 overflow-hidden align-middle focus-visible:outline-current";
const LOOK = cn(BOX, "mx-px max-w-[min(14rem,100%)] items-center gap-1.5 rounded-3xl bg-act/14 px-2 text-[0.853em]/6 font-medium whitespace-nowrap no-underline [&_svg]:size-3.75 [&_svg]:shrink-0 [&_svg]:text-act-ink group-data-[variant=default]/bubble:bg-primary-foreground/20 group-data-[variant=default]/bubble:[&_svg]:text-inherit");
const SHOT = cn(BOX, "static mx-0.5 w-10 cursor-zoom-in rounded-md ring-1 ring-foreground/20 group-data-[variant=default]/bubble:ring-2 group-data-[variant=default]/bubble:ring-primary-foreground/70");

type Of = { chip: Chipped };

function Named({ icon, label }: { icon: ReactNode; label: string }): ReactNode {
  return <>{icon}<span className="truncate">{label}</span></>;
}

function Leads({ chip: { to, label }, icon }: Of & { icon: ReactNode }): ReactNode {
  return <Hint text={label}><To to={to} className={LOOK}><Named icon={icon} label={label} /></To></Hint>;
}

function Faced({ chip, picture, id }: Of & { picture: string; id: string }): ReactNode {
  return <Leads chip={chip} icon={<span className="-ms-0.5 inline-flex"><Face picture={picture} id={id} size={18} /></span>} />;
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

function Stored({ chip: { to, label } }: Of): ReactNode {
  const size = useSize(to);
  return <Hint text={size === "" ? label : label + " · " + size}><a href={to} download={label} className={LOOK}><Named icon={<FileIcon weight="bold" />} label={label} /></a></Hint>;
}

function Mon({ chip, away }: Of & { away: ReactNode }): ReactNode {
  const mon = useMonland((s) => s.team.find((m) => "/m/" + m.id === chip.to));
  return mon === undefined ? away : <Faced chip={chip} picture={mon.picture} id={mon.id} />;
}

function Page({ chip, away }: Of & { away: ReactNode }): ReactNode {
  const at = useAt(chip.to);
  return at === null ? away : <Leads chip={chip} icon={<AddonIcon icon={at.piece.icon} bold />} />;
}

// away: what stands there when it leads nowhere now, as its mon is deleted or its addon is off
export function Chip({ chip, away }: Of & { away: ReactNode }): ReactNode {
  switch (chip.$) {
    case "picture": {
      return <Shot chip={chip} />;
    }
    case "file": {
      return <Stored chip={chip} />;
    }
    case "link": {
      return <Page chip={chip} away={away} />;
    }
    case "mon": {
      return <Mon chip={chip} away={away} />;
    }
    case "submon": {
      return <Faced chip={chip} picture="" id={submon_seed(chip.to.split("/").pop() ?? "")} />;
    }
    case "skill": {
      return <span className={LOOK}><Named icon={<LightningIcon weight="fill" />} label={chip.label} /></span>;
    }
  }
}
