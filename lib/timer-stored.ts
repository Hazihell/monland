import { z } from "zod";
import { parse } from "./json.ts";
import { type Tag, timer_read, type Timer } from "./timer.ts";

const RUN = z.looseObject({ device: z.string().brand<"DeviceName">(), command: z.string(), tell: z.number(), failed: z.number(), told: z.boolean(), owed: z.string().nullable() });

export const TIMER: z.ZodType<Timer> = z.looseObject({ id: z.string().brand<"TimerId">(), text: z.string(), at: z.string(), cron: z.string().nullable(), zone: z.string(), run: RUN.optional() }).transform(timer_read);

const TAG: z.ZodType<Tag> = z.object({ timer: z.string().brand<"TimerId">(), run: z.string().brand<"TokenId">(), once: z.boolean().catch(false), device: z.string().brand<"DeviceName">() });

export function tag_read(text: string): Tag | null {
  return TAG.safeParse(parse(text)).data ?? null;
}
