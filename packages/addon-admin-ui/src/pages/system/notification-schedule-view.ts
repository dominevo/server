/** A weekly schedule as the notification centre's bridge actions answer it. */
import { z } from 'zod'

const MINUTES_PER_DAY = 24 * 60
const MinuteOfDaySchema = z
  .number()
  .int()
  .min(0)
  .max(MINUTES_PER_DAY - 1)

export const NcScheduleViewSchema = z.object({
  timezone: z.string().min(1),
  windows: z
    .array(
      z.object({
        days: z.array(z.number().int().min(0).max(6)).min(1),
        startMinute: MinuteOfDaySchema,
        endMinute: MinuteOfDaySchema,
      }),
    )
    .min(1),
  invert: z.boolean().optional(),
})
