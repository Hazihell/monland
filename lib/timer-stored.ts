import { z } from "zod";
import { timer_read, type Timer } from "./timer.ts";

const RUN = z.looseObject({ device: z.string().brand<"DeviceName">(), command: z.string(), tell: z.number(), failed: z.number(), told: z.boolean(), owed: z.string().nullable() });

export const TIMER: z.ZodType<Timer> = z.looseObject({ id: z.string().brand<"TimerId">(), text: z.string(), at: z.string(), cron: z.string().nullable(), zone: z.string(), run: RUN.optional() }).transform(timer_read);
