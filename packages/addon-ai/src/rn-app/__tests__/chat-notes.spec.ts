import type { AiFailure, AiUnavailableReason } from '@dominevo/viewer-kit'
import { describe, expect, it } from 'vitest'
import en from '../../../i18n/en.json'
import it_ from '../../../i18n/it.json'
import { answererOf } from '../chat-answerer.js'
import { FOLLOWING, nextFollow, shiftFollow } from '../chat-follow.js'
import { failureNote, limitNote, type Note, noticeNote, unavailableNote } from '../chat-notes.js'

const REASONS: Readonly<Record<AiUnavailableReason, true>> = {
  'not-supported': true,
  'device-not-eligible': true,
  'system-setting-off': true,
  'language-not-supported': true,
  'language-missing': true,
  'hub-not-configured': true,
  'hub-not-permitted': true,
  'hub-session-renewing': true,
  'hub-unreachable': true,
  'images-not-supported': true,
  'excluded-by-choice': true,
  'switched-off': true,
}
const NOW = new Date(2026, 11, 25, 18, 0, 0).getTime()
const LIMITS = { contextTokens: null, maxInputChars: 1, maxOutputChars: 1, maxBatch: 1 }
const FAILURES: readonly AiFailure[] = [
  { status: 'cancelled' },
  { status: 'busy' },
  { status: 'error' },
  { status: 'invalid-output' },
  { status: 'refused', by: 'model' },
  { status: 'too-long', limits: LIMITS },
  { status: 'limit-reached', retryAfterMs: null },
  { status: 'consent-needed', reach: 'hub-cloud' },
]

const catalogs: readonly Readonly<Record<string, string>>[] = [en, it_]
const hasWords = (note: Note): void => {
  for (const key of [note.key, note.nextKey])
    if (key !== undefined)
      for (const catalog of catalogs) expect(catalog[key], key).toEqual(expect.any(String))
}

describe('every state has its words, in both languages', () => {
  it('each reason why nobody can answer, with its next step', () => {
    for (const reason of Object.keys(REASONS) as readonly AiUnavailableReason[]) {
      for (const onWeb of [true, false]) {
        const note = unavailableNote(reason, onWeb)
        expect(note.nextKey).toBeDefined()
        hasWords(note)
      }
    }
  })

  it('each way a run fails, and each notice at the field', () => {
    for (const failure of FAILURES)
      for (const partial of [true, false])
        hasWords(failureNote({ failure, retryAt: null, partial }, NOW, 'it', false))
    for (const notice of [
      { kind: 'consent' },
      { kind: 'too-long', maxChars: null },
      { kind: 'too-long', maxChars: 10 },
      { kind: 'nobody' },
    ] as const) {
      const note = noticeNote(notice, { kind: 'checking' }, false)
      expect(note).not.toBeNull()
      if (note !== null) hasWords(note)
    }
  })

  it('a refusal and a message too long are not asked again as they are', () => {
    for (const failure of FAILURES) {
      const { action } = failureNote({ failure, retryAt: null, partial: false }, NOW, 'it', false)
      const same = failure.status === 'refused' || failure.status === 'too-long'
      expect(action).toBe(same ? null : 'retry')
    }
  })
})

describe('when one may ask again after a limit', () => {
  const at = (ms: number | null): Note => limitNote(ms === null ? null : NOW + ms, NOW, 'it')

  it('says the time, rounded up to the minute', () => {
    expect(at(10 * 60_000 + 1)).toMatchObject({ key: 'chat.limit.at', vars: { time: '18:11' } })
  })
  it('adds the day when it is not today', () => {
    expect(at(24 * 3_600_000)).toMatchObject({
      key: 'chat.limit.on',
      vars: { day: 'sabato 26 dicembre', time: '18:00' },
    })
  })
  it('does not invent a time', () => {
    expect(at(null).key).toBe('chat.limit.later')
    expect(at(59_000).key).toBe('chat.limit.soon')
    expect(at(0).key).toBe('chat.limit.now')
  })
})

describe('who answers', () => {
  it('not known yet is not "nobody"', () => {
    expect(answererOf({ state: 'unknown' })).toEqual({ kind: 'checking' })
  })
  it('an online service is the hub, before the consent too', () => {
    expect(answererOf({ state: 'consent-needed', reach: 'hub-cloud' })).toEqual({
      kind: 'ready',
      who: 'hub',
    })
    expect(answererOf({ state: 'preparing', reach: 'device' })).toEqual({
      kind: 'preparing',
      who: 'device',
    })
  })
})

describe('following the growing answer', () => {
  const spot = (offset: number, content = 1000) => ({ offset, viewport: 400, content })
  const end = nextFollow(FOLLOWING, spot(600))

  it('goes on while the text grows under a still view', () => {
    expect(nextFollow(end, spot(600, 1400)).following).toBe(true)
  })
  it('stops at the first scroll up, also close to the end', () => {
    const up = nextFollow(end, spot(590))
    expect(up.following).toBe(false)
    expect(nextFollow(up, spot(590, 1400)).following).toBe(false)
  })
  it('starts again at the end, and a bounce past the end does not stop it', () => {
    const up = nextFollow(end, spot(200))
    expect(nextFollow(up, spot(580)).following).toBe(true)
    expect(nextFollow(nextFollow(end, spot(640)), spot(600)).following).toBe(true)
  })
  it('text that came in above moves the view by as much, and changes nothing else', () => {
    const up = nextFollow(end, spot(20))
    expect(shiftFollow(up, 500)).toEqual({ following: false, offset: 520 })
    expect(shiftFollow(end, 500)).toEqual({ following: true, offset: 1100 })
    expect(shiftFollow(up, -80).offset).toBe(0)
    // Its own scroll event is not a scroll up.
    expect(nextFollow(shiftFollow(end, 500), spot(1100, 1500)).following).toBe(true)
  })
})
