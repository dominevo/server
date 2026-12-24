/**
 * planning#1504: a `notification-answers` provider takes an answer only from the notification
 * centre. `isNotificationAnswersCaller` is the one check every provider calls first.
 */
import { describe, expect, it } from 'vitest'
import {
  isNotificationAnswersCaller,
  NOTIFICATION_ANSWERS_CALLER,
} from '../notification-answers.cap.js'

describe('isNotificationAnswersCaller', () => {
  it('is true only for a call stamped by the notification centre', () => {
    expect(isNotificationAnswersCaller({ callerAddonId: NOTIFICATION_ANSWERS_CALLER })).toBe(true)
  })

  it('refuses another addon, a call with no stamp and anything that is not an object', () => {
    for (const input of [
      { callerAddonId: 'words' },
      { callerAddonId: '' },
      { callerAddonId: 7 },
      { answerId: 'a' },
      {},
      null,
      undefined,
      NOTIFICATION_ANSWERS_CALLER,
    ]) {
      expect(isNotificationAnswersCaller(input)).toBe(false)
    }
  })
})
