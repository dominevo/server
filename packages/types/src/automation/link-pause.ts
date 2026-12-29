/** A pause of a link that still has to follow its origin (`run/link-brake.ts`), as the hub keeps it. */
import { z } from 'zod'

export const LinkPauseSchema = z.object({
  /** The state the link starts from. With `does` it names the pause: a link edited in either drops it. */
  deviceId: z.number().int().nonnegative(),
  cap: z.string().min(1),
  fieldPath: z.string().min(1),
  becomes: z.boolean(),
  /** What the link does: the targets, the action, its args and how long it holds, as JSON. */
  does: z.string().min(1),
  /** When the pause is over (ms epoch). */
  until: z.number(),
})
export type LinkPause = z.infer<typeof LinkPauseSchema>

/** A link has at most ten sources; an automation reports no more pauses than this. */
export const LINK_PAUSES_MAX = 64
export const LinkPausesSchema = z.array(LinkPauseSchema).max(LINK_PAUSES_MAX)
