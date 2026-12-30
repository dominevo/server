/** planning#1754: what a push says of a GIF that is still being made, per kind of phone. */
import type { Notification } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  ASKS_FOR_PENDING_MEDIA_SINCE,
  lateMediaOf,
  withoutUnaskedPending,
} from '../push/late-media.js'
import { shrinkingSteps } from '../push/push-payload.js'

const id = (letter: string): string => `art_${letter.repeat(22)}`
const [STILL, GIF, OTHER] = [id('s'), id('g'), id('o')]
const ASKS: ReadonlyMap<string, string> = new Map([['ios', '0.2.0']])

const PUSH: Notification = {
  title: 'Gate',
  body: 'Rang',
  format: 'text',
  priority: 3,
  attachments: [
    { mediaType: 'image', artifactId: STILL, sizeBytes: 10 },
    { mediaType: 'gif', artifactId: GIF, pending: true },
    { mediaType: 'image', artifactId: OTHER, sizeBytes: 30 },
    { mediaType: 'live-grant', url: 'live/12/d1' },
  ],
}

const wholeOf = (notification: Notification) => shrinkingSteps(notification)[0]?.plain

describe('a push with a file that is still being made', () => {
  it('names it at its own place in att, and not in the media list matched to the finished ones', () => {
    const plain = wholeOf(PUSH)
    expect(plain?.att).toEqual([
      `IMAGE:artifact:${STILL}`,
      `GIF_PENDING:artifact:${GIF}`,
      `IMAGE:artifact:${OTHER}`,
      'LIVE_GRANT:live/12/d1',
    ])
    expect(plain?.media).toEqual([
      { t: 'IMAGE', bytes: 10 },
      { t: 'IMAGE', bytes: 30 },
    ])
  })

  it('has the word for a picture and a GIF only', () => {
    const att = wholeOf({
      ...PUSH,
      attachments: [
        { mediaType: 'image', artifactId: STILL, pending: true },
        { mediaType: 'video', artifactId: GIF, pending: true },
        { mediaType: 'audio', artifactId: OTHER, pending: true },
      ],
    })?.att
    expect(att).toEqual([`IMAGE_PENDING:artifact:${STILL}`])
  })
})

describe('what a phone does with a file that is still being made', () => {
  it.each([
    ['android', '0.0.1', 'left-out'],
    ['android', '', 'left-out'],
    ['ios', '9.9.9', undefined],
    ['web', '9.9.9', undefined],
    ['', '', undefined],
  ])('%s %s, as released: %s', (platform, appVersion, expected) => {
    expect(lateMediaOf({ platform, appVersion })).toBe(expected)
  })

  it.each([
    ['ios', '0.2.0', 'pending'],
    ['ios', '0.10.0', 'pending'],
    ['ios', '0.1.9', undefined],
    ['ios', '', undefined],
    ['android', '0.2.0', 'left-out'],
  ])('%s %s, once an iPhone app asks again: %s', (platform, appVersion, expected) => {
    expect(lateMediaOf({ platform, appVersion }, ASKS)).toBe(expected)
  })

  it('no released app asks again yet', () => {
    expect([...ASKS_FOR_PENDING_MEDIA_SINCE]).toEqual([])
  })

  it('an app that would not ask is never shown the pending entry', () => {
    const app = { platform: 'ios', appVersion: '0.2.0' }
    expect(withoutUnaskedPending(PUSH, app, ASKS)).toBe(PUSH)
    expect(withoutUnaskedPending(PUSH, app).attachments?.map((a) => a.artifactId)).toEqual([
      STILL,
      OTHER,
      undefined,
    ])
    const alone: Notification = {
      ...PUSH,
      attachments: [{ mediaType: 'gif', artifactId: GIF, pending: true }],
    }
    expect('attachments' in withoutUnaskedPending(alone, app)).toBe(false)
  })
})
