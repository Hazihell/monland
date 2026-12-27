import { cn } from "cn";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Reading } from "./measure.ts";
import type { Use } from "../../protocol/addon.ts";
import { cores_of, figures, on_for, size, top, uses, type Figure, type Figures } from "./words.ts";

type Piece = { monland: { call: (name: string, input?: Record<string, unknown>) => Promise<string>; open: (to: Use) => void } };

const EVERY_MS = 2000;
const BAR_FULL_AT = 95;

const COLUMNS: Array<{ key: keyof Figures; label: string; unit: string }> = [
  { key: "temp", label: "Temp", unit: " °C" },
  { key: "cpu", label: "CPU", unit: "%" },
  { key: "memory", label: "RAM", unit: "%" },
  { key: "disk", label: "Disk", unit: "%" },
];

const LAST = "monland.this-pc.columns";

// mons: with what each of them uses
function useNow(monland: Piece["monland"], mons = false): { box: RefObject<HTMLDivElement | null>; now: Reading | null; why: string | null } {
  const box = useRef<HTMLDivElement>(null);
  const [got, set] = useState<{ now: Reading | null; why: string | null }>({ now: null, why: null });
  useEffect(() => {
    let [near, asking, over] = [false, false, false];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      clearTimeout(timer);
      if (over || asking || !near || document.visibilityState !== "visible") {
        return;
      }
      asking = true;
      try {
        const now: unknown = JSON.parse(await monland.call("now", mons ? { mons } : {}));
        set({ now: now as Reading, why: null });
      } catch (err) {
        set({ now: null, why: err instanceof Error ? err.message : String(err) });
      }
      asking = false;
      timer = setTimeout(() => void ask(), EVERY_MS);
    };
    const again = () => void ask();
    const seen = new IntersectionObserver((all) => {
      near = all.at(-1)?.isIntersecting === true;
      again();
    });
    box.current && seen.observe(box.current);
    document.addEventListener("visibilitychange", again);
    return () => {
      over = true;
      clearTimeout(timer);
      seen.disconnect();
      document.removeEventListener("visibilitychange", again);
    };
  }, [monland, mons]);
  return { box, ...got };
}

export function Menu({ monland }: Piece): ReactNode {
  const { box, now, why } = useNow(monland);
  const all = now === null ? null : figures(now);
  const told = all === null ? localStorage.getItem(LAST) : COLUMNS.filter(({ key }) => (key === "disk" ? all.disk?.hot : all[key] !== null)).map(({ key }) => key).join();
  useEffect(() => {
    try {
      told !== null && localStorage.setItem(LAST, told);
    } catch {
      // full storage: the next look finds its columns again
    }
  }, [told]);
  const columns = (told ?? "temp,cpu,memory").split(",");
  return (
    <div ref={box}>
      <div className="flex items-center gap-(--row-gap)">
        <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M12 16v4M8 20h8" /></svg>
        This PC
      </div>
      <div className={cn("ms-[calc(--spacing(5)+var(--row-gap))] mt-2 grid leading-[1.3]", columns.length > 3 ? "grid-cols-[1.3fr_1fr_1fr_1fr] max-[18rem]:grid-cols-2" : "grid-cols-3 max-[14rem]:grid-cols-2", told === null && why === null && "invisible")}>
        {COLUMNS.filter(({ key }) => columns.includes(key)).map(({ key, label, unit }) => {
          const figure = all?.[key];
          return (
            <div key={key}>
              <div className={cn("font-semibold whitespace-nowrap tabular-nums", figure?.hot === true && "text-destructive")}>{figure == null ? "–" : figure.n + unit}</div>
              <div className="text-[0.8125rem] font-normal text-muted-foreground">{label}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Page({ monland }: Piece): ReactNode {
  const { box, now, why } = useNow(monland, true);
  const all = now === null ? null : figures(now);
  return (
    <div ref={box}>
      <p className={cn("text-[0.9375rem]", why === null ? "text-muted-foreground" : "text-destructive")}>{why !== null ? "The numbers can't be read now: " + why : now === null ? "…" : on_for(now.on)}</p>
      <Bar name="Temperature" figure={all?.temp} full={BAR_FULL_AT} value={(n) => n + " °C"} more="Processor. Gets hot from 85 °C" />
      <Bar name="CPU" figure={all?.cpu} value={(n) => n + "%"} more={now === null ? "" : cores_of(now)} />
      <Bar name="Memory" figure={all?.memory} value={() => (now?.memory == null ? "" : size(now.memory.total - now.memory.free))} more={now?.memory == null ? "" : "of " + size(now.memory.total) + ", " + size(now.memory.free) + " can still be used"} />
      <Bar name="Disk" figure={all?.disk} value={() => (now?.disk == null ? "" : size(now.disk.used))} more={now?.disk == null ? "" : "of " + size(now.disk.total) + ", " + size(now.disk.free) + " free"} />
      <Most using={now?.using} open={monland.open} />
    </div>
  );
}

function Most({ using, open }: { using: Use[] | null | undefined; open: (to: Use) => void }): ReactNode {
  const label = useId();
  const most = using == null ? [] : top(using);
  return (
    <section aria-labelledby={label} className="py-4">
      <h2 id={label} className="font-semibold">Using the most</h2>
      {most.length === 0 ? <p className="mt-2 text-muted-foreground">{using === undefined ? "–" : using === null ? "This computer doesn't say." : "No mon is using the PC now"}</p> : (
        <ul className="-mx-2 mt-1">
          {most.map((x) => (
            <li key={x.submon ?? x.mon}>
              <button type="button" className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-2 text-start outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50" onClick={() => open(x)}>
                <span className="min-w-0 flex-1 wrap-anywhere">{x.name}{x.submon === undefined ? null : <span className="text-muted-foreground"> ({x.mon_name})</span>}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{uses(x)}</span>
                <svg className="size-4 shrink-0 text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Bar({ name, figure, full = 100, value, more }: { name: string; figure: Figure | null | undefined; full?: number; value: (n: number) => string; more: string }): ReactNode {
  const label = useId();
  const text = figure == null ? null : value(figure.n);
  return (
    <div className="border-b border-border py-4 last:border-b-0">
      <div className="flex items-baseline justify-between gap-3">
        <span id={label} className="font-semibold">{name}</span>
        {figure === null
          ? <span className="leading-[2.4rem] text-muted-foreground">Not available</span>
          : <span className={cn("font-display text-[1.625rem] leading-[2.4rem] font-bold tabular-nums", figure?.hot === true && "text-destructive")}>{text ?? "–"}</span>}
      </div>
      {figure === null ? null : (
        <div role="meter" aria-labelledby={label} aria-valuenow={figure?.n ?? 0} aria-valuemax={full} aria-valuetext={text ?? "Not known yet"} className="my-2 h-2 overflow-hidden rounded-full bg-secondary">
          <div className={cn("h-full rounded-full", figure?.hot === true ? "bg-destructive" : "bg-primary")} style={{ width: Math.min(100, (figure?.n ?? 0) / full * 100) + "%" }} />
        </div>
      )}
      <div className="min-h-[1.4rem] text-[0.9375rem] text-muted-foreground">{figure === undefined ? "" : figure === null ? "This computer doesn't say." : more}</div>
    </div>
  );
}
