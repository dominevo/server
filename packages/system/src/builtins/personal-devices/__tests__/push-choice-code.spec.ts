/**
 * planning#1504: a choice button of a raised notification travels in the app push as its code.
 *
 * Disarm: read the code only from the link in `actionsOf` -> "a button with a code and no link"
 * fails (the button is skipped). Prefer the link's code when both are there -> nothing here
 * fails, and nothing sends both; "a rule button" pins that a linked button is unchanged.
 */
import { describe, expect, it } from 'vitest'
import { type CanonicalNotification, shrinkingPlaintexts } from '../push/push-payload.js'

function actsOf(notification: CanonicalNotification): unknown {
  return shrinkingPlaintexts(notification)[0]?.act
}

const base: CanonicalNotification = {
  title: 'Time to practise',
  body: 'das Haus',
  format: 'text',
  priority: 3,
}

describe('a coded button in the app push (planning#1504)', () => {
  it('a button with a code and no link is a RULE entry with that code', () => {
    const acts = actsOf({
      ...base,
      actions: [
        { id: 'choice-h1', label: 'In 1 hour', code: 'c.h1', mode: 'background' },
        {
          id: 'choice-tomorrow',
          label: 'Tomorrow morning',
          code: 'c.tomorrow',
          icon: 'snooze',
          mode: 'background',
        },
      ],
    })
    expect(acts).toEqual([
      { t: 'RULE', c: 'c.h1', title: 'In 1 hour' },
      { t: 'RULE', c: 'c.tomorrow', title: 'Tomorrow morning', icon: 'snooze' },
    ])
  })

  it('a rule button keeps the code of its link, and one with neither is still left out', () => {
    const acts = actsOf({
      ...base,
      actions: [
        { id: 'a', label: 'Open', url: 'https://hub.test/a/grant-a?exp=1&sig=s' },
        { id: 'b', label: 'Nothing' },
        {
          id: 'c',
          label: 'Disarm',
          url: 'https://hub.test/confirm/grant-c?exp=1&sig=s',
          unlock: { url: 'https://hub.test/run/grant-d?exp=1&sig=s' },
        },
      ],
    })
    expect(acts).toEqual([
      { t: 'RULE', c: 'grant-a', title: 'Open' },
      { t: 'RULE', c: 'grant-d', title: 'Disarm', authenticationRequired: true },
    ])
  })
})
