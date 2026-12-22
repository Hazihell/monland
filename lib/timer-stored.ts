import { z } from "zod";
import type { Timer } from "./timer.ts";

const RUN = z.looseObject({ device: z.string().brand<"DeviceName">(), command: z.string(), tell: z.number(), failed: z.number(), told: z.boolean(), owed: z.string().nullable() });

// a timer as it's stored: a run timer's label is its text, and its run
// tells it from a wake timer
export const TIMER: z.ZodType<Timer> = z.looseObject({ id: z.string().brand<"TimerId">(), text: z.string(), at: z.string(), cron: z.string().nullable(), zone: z.string(), run: RUN.optional() })
  .transform(({ text, run, ...t }) => (run === undefined ? { ...t, $: "wake" as const, text } : { ...t, $: "run" as const, label: text, run }));

export function timer_stored(timer: Timer): object {
  if (timer.$ === "wake") {
    const { $: _, id, text, ...t } = timer;
    return { id, text, ...t };
  }
  const { $: _, id, label, ...t } = timer;
  return { id, text: label, ...t };
}
