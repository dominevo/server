/** The notification of a title's move to another folder, to the phones of who started it. */
import {
  type IScopedLogger,
  type Locale,
  type NotificationRaiseAboutInput,
  type NotificationRaiseResult,
  type NotificationSendDoor,
  raiseAboutSubject,
  SUPPORTED_LOCALES,
} from '@dominevo/types'
import type { EndedMove, TellMoveEnded } from '../files/move-notice.js'
import { notifyText } from './texts.js'

const TITLE_MAX = 200

export function moveEndedMessage(move: EndedMove, language: Locale): NotificationRaiseAboutInput {
  const body = (locale: Locale): string => notifyText(locale, `move.${move.outcome}`)
  const title = move.title.slice(0, TITLE_MAX)
  return {
    occurrenceKey: `media-move:${move.moveId}`,
    // The person's own phones and tablets; with none, nothing is sent.
    recipients: [{ kind: 'user', userId: move.userId }],
    category: 'media',
    title,
    body: body(language),
    translations: Object.fromEntries(
      SUPPORTED_LOCALES.map((locale) => [locale, { title, body: body(locale) }]),
    ),
    open: { app: 'media', target: `folder:${move.itemId}` },
    subject: { ids: [move.itemId] },
  }
}

/** Whether a later raise could do better than this answer. */
const isOwed = (result: NotificationRaiseResult): boolean =>
  result.status === 'failed' || (result.status === 'refused' && result.reason === 'rate-limited')

export function createMoveEndedTeller(deps: {
  readonly door: NotificationSendDoor
  readonly language: () => Locale
  readonly logger: IScopedLogger
}): TellMoveEnded {
  return async (move) => {
    const { results } = await raiseAboutSubject(deps.door, moveEndedMessage(move, deps.language()))
    const owed = results.length === 0 || results.some(isOwed)
    deps.logger.info('notification of a move to another folder', {
      tags: { itemId: move.itemId },
      meta: { outcome: move.outcome, results: results.map((result) => result.status), owed },
    })
    return owed ? 'later' : 'done'
  }
}
