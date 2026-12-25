import type {
  NotificationRaiseContentRefusal,
  NotificationRaiseInput,
  NotificationRaiseOutput,
} from '../capabilities/notification-send.cap.js'

/** The raise without anything drawn: its words alone. */
function undrawn(input: NotificationRaiseInput): NotificationRaiseInput {
  const { blocks: _blocks, translations, ...rest } = input
  if (translations === undefined) return rest
  return {
    ...rest,
    translations: Object.fromEntries(
      Object.entries(translations).map(([locale, { blocks: _own, ...words }]) => [locale, words]),
    ),
  }
}

/**
 * Raise a notification whose blocks are only a better way to show its words (planning#1607): when
 * the centre refuses the drawing, it is raised again with the words alone. A drawing never costs a
 * message. `onRefused` is told why, for the log. Give the raise a `body` that stands alone.
 */
export async function raiseDrawn(
  raise: (input: NotificationRaiseInput) => Promise<NotificationRaiseOutput>,
  input: NotificationRaiseInput,
  onRefused: (refusal: NotificationRaiseContentRefusal | undefined) => void,
): Promise<NotificationRaiseOutput> {
  const answer = await raise(input)
  const refused = answer.results.find(
    (result) => result.status === 'refused' && result.reason === 'content-refused',
  )
  // The drawing is judged once for the whole raise: one refusal of it is everybody's.
  if (refused?.status !== 'refused') return answer
  onRefused(refused.contentRefusal)
  return raise(undrawn(input))
}
