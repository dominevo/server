import { z } from 'zod'
import { LocaleSchema } from '../i18n/locales.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import {
  NC_OWN_HISTORY_LIMIT_DEFAULT,
  NC_OWN_HISTORY_LIMIT_MAX,
  NcOwnHistoryResultSchema,
} from './notification-rules.cap.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

export const NotificationOwnHistoryInputSchema = z.object({
  cursor: z.string().min(1).max(256).optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(NC_OWN_HISTORY_LIMIT_MAX)
    .default(NC_OWN_HISTORY_LIMIT_DEFAULT),
  locale: LocaleSchema.optional(),
  ifChangedSince: z.string().min(1).max(128).optional(),
})
export type NotificationOwnHistoryInput = z.infer<typeof NotificationOwnHistoryInputSchema>

/**
 * `notification-own-history` (planning#1344) — the notifications a PERSON was sent, newest first.
 *
 * It is a capability of its own, with its one method, so that exactly this read can be handed to a
 * person's credential (an app session, a phone or a watch minted for them): a capability scope
 * reaches every method of its cap, and the rules cap's other reads are not a person's to hand on.
 *
 * Whose history is never an input: it is the caller the hub stamped (a session, or the person a
 * credential was minted for), so another person's rows are unreachable by construction, and an
 * administrator reads their own like anyone else.
 *
 * What reaches a person: the delivered rows of the targets they own, of a notifier group any of
 * whose members is one of those targets, of a bucket that reaches them, and of an audience they
 * belong to. A row folded into a group summary, a row still pending or dead and a deleted one are
 * not listed.
 */
export const notificationOwnHistoryCapability = {
  name: 'notification-own-history',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /**
     * `ifChangedSince` is the `revision` of the last answer: while the page would read the same,
     * the answer is `{ unchanged: true }`. `title` and `body` are the words as they were SENT
     * (frozen at delivery, in the hub's notification language); `locale` is part of the
     * revision, and no stored text is rewritten into it.
     */
    getOwnHistory: method(NotificationOwnHistoryInputSchema, NcOwnHistoryResultSchema, {
      auth: 'protected',
      kind: 'query',
      caller: 'required',
      role: 'baseline',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition
export type INotificationOwnHistoryProvider = InferProvider<typeof notificationOwnHistoryCapability>
