/**
 * Raise a notification about something not everybody may see (planning#1589).
 *
 * A notification centre that does not know `subject` drops the field and sends to everybody. So the
 * running centre is asked first, at every raise (it can be replaced between two of them), and
 * nothing is raised unless it says it honours the field. The answer is then `failed` for every
 * recipient, which the caller already treats as "not stored: raise again".
 */
import { errMsg } from '../utils/err-msg.js'
import type {
  NotificationRaiseInput,
  NotificationRaiseOutput,
  NotificationRaiseSubject,
  NotificationSendSupport,
} from '../capabilities/notification-send.cap.js'

export type NotificationRaiseAboutInput = NotificationRaiseInput & {
  readonly subject: NotificationRaiseSubject
}

/** The two calls of `notification-send` this needs; `ctx.api.notificationSend` fits as it is. */
export interface NotificationSendDoor {
  readonly getSupport: {
    query(input: Record<string, never>): Promise<NotificationSendSupport | undefined>
  }
  readonly raise: { mutate(input: NotificationRaiseInput): Promise<NotificationRaiseOutput> }
}

export async function raiseAboutSubject(
  door: NotificationSendDoor,
  input: NotificationRaiseAboutInput,
): Promise<NotificationRaiseOutput> {
  let refusal: string | null = 'the notification centre does not check who may see a subject'
  try {
    if ((await door.getSupport.query({}))?.subject === true) refusal = null
  } catch (err) {
    refusal = `${refusal}: ${errMsg(err)}`
  }
  if (refusal === null) return door.raise.mutate(input)
  const error = refusal
  return {
    results: input.recipients.map((named, recipient) => ({
      recipient,
      ...(named.kind === 'target' ? { targetId: named.targetId } : {}),
      status: 'failed' as const,
      error,
    })),
  }
}
