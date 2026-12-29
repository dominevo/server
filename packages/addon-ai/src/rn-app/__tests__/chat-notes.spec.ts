import type { AiFailure, AiUnavailableReason } from '@dominevo/viewer-kit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import en from '../../../i18n/en.json'
import it_ from '../../../i18n/it.json'
import { answererOf } from '../chat-answerer.js'
import { FOLLOWING, nextFollow } from '../chat-follow.js'
import { type ReachedLimit, reachedLimit } from '../chat-limit.js'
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
  'model-not-available': true,
  'model-preparing': true,
  'excluded-by-choice': true,
  'switched-off': true,
}
const NOW = new Date(2026, 11, 25, 18, 0, 0).getTime()
const IN_APP = { onWeb: false, canPick: true }
const IN_BROWSER = { onWeb: true, canPick: true }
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
      for (const onWeb of [true, false])
        for (const canPick of [true, false]) {
          const note = unavailableNote(reason, { onWeb, canPick })
          expect(note.nextKey).toBeDefined()
          hasWords(note)
          // A button never offers a list that is not there.
          if (!canPick) expect(note.action).not.toBe('who')
        }
    }
  })

  it('a model on its way is worth asking again, and the list says so too', () => {
    expect(unavailableNote('model-preparing', IN_APP).action).toBe('retry')
    for (const catalog of catalogs)
      expect(catalog['chat.pick.why.model-preparing']).toEqual(expect.any(String))
  })

  it('each way a run fails, and each notice at the field', () => {
    for (const failure of FAILURES)
      for (const partial of [true, false])
        hasWords(failureNote({ failure, limit: null, partial }, NOW, 'it', IN_APP))
    for (const notice of [
      { kind: 'consent' },
      { kind: 'too-long', maxChars: null },
      { kind: 'too-long', maxChars: 10 },
      { kind: 'nobody' },
      { kind: 'photo', problem: 'permission-denied' },
      { kind: 'photo', problem: 'type-not-supported' },
      { kind: 'photo', problem: 'too-large' },
      { kind: 'photo', problem: 'too-many' },
      { kind: 'photo', problem: 'storage-full' },
      { kind: 'photo', problem: 'failed' },
      { kind: 'kept', end: { kind: 'stopped' } },
      ...FAILURES.map((failure) => ({
        kind: 'kept' as const,
        end: { kind: 'failed' as const, failure, limit: null },
      })),
    ] as const) {
      const note = noticeNote(notice, { kind: 'checking' }, NOW, 'it', IN_APP)
      expect(note).not.toBeNull()
      if (note !== null) hasWords(note)
    }
  })

  it('a photo that could not be read is named, alone or not, in the last message or before', () => {
    const at = { failure: { status: 'error' }, limit: null, partial: false } as const
    const keys = [1, 2].flatMap((count) =>
      [true, false].map((last) => {
        const note = failureNote({ ...at, photo: { n: count, count, last } }, NOW, 'it', IN_APP)
        hasWords(note)
        expect(note).toMatchObject({ vars: { n: count, total: count }, action: 'retry' })
        return note.key
      }),
    )
    expect(new Set(keys).size).toBe(4)
  })

  it('a refusal and a message too long are not asked again as they are', () => {
    for (const failure of FAILURES) {
      const { action } = failureNote({ failure, limit: null, partial: false }, NOW, 'it', IN_APP)
      const same = failure.status === 'refused' || failure.status === 'too-long'
      expect(action).toBe(same ? null : 'retry')
    }
  })
})

describe('which limit was reached, and when it starts again', () => {
  const EVENING = Date.UTC(2026, 11, 26, 18, 0, 0)
  const MIDNIGHT = Date.UTC(2026, 11, 27)
  const today: ReachedLimit = { kind: 'day', passesAt: MIDNIGHT, startsAgainAt: MIDNIGHT }
  const wordsIn = (zone: string, now: number, limit: ReachedLimit = today): Note => {
    vi.stubEnv('TZ', zone)
    return limitNote(limit, now, 'it')
  }
  afterEach(() => vi.unstubAllEnvs())

  it('up to a minute is the limit of a minute, longer is the limit of the day', () => {
    expect(reachedLimit(60_000, EVENING)).toEqual({
      kind: 'minute',
      passesAt: EVENING + 60_000,
    })
    expect(reachedLimit(MIDNIGHT - EVENING, EVENING)).toEqual(today)
    expect(reachedLimit(null, EVENING)).toEqual({ kind: 'unknown' })
  })

  it('the day starts again at midnight UTC, not when the answer came plus the wait', () => {
    // The hub counted the wait before the answer travelled, and the clock of a phone may be wrong.
    for (const late of [1, 900, 4 * 60_000, -4 * 60_000])
      expect(reachedLimit(MIDNIGHT - EVENING, EVENING + late)).toEqual({
        ...today,
        passesAt: MIDNIGHT + late,
      })
  })

  it('a clock that is wrong here does not end the limit early or late', () => {
    // Ahead by ten hours: past midnight here, with six hours still to wait. Behind by two: the other way round.
    for (const wrong of [10 * 3_600_000, -2 * 3_600_000]) {
      const here = EVENING + wrong
      const limit = reachedLimit(MIDNIGHT - EVENING, here)
      expect(wordsIn('Europe/Rome', here, limit)).toMatchObject({ vars: { time: '01:00' } })
      const passes = here + (MIDNIGHT - EVENING)
      expect(limitNote(limit, passes - 1, 'it').key).not.toBe('chat.limit.now')
      expect(limitNote(limit, passes, 'it').key).toBe('chat.limit.now')
    }
  })

  it("says it in the person's own time, with the day when it is not today", () => {
    expect(wordsIn('Europe/Rome', EVENING)).toEqual({
      key: 'chat.limit.day.on',
      vars: { day: 'domenica 27 dicembre', time: '01:00' },
      action: 'retry',
    })
    expect(wordsIn('America/New_York', EVENING)).toEqual({
      key: 'chat.limit.day.at',
      vars: { time: '19:00' },
      action: 'retry',
    })
    // Half past midnight in Rome: the day of the limit is not over yet.
    expect(wordsIn('Europe/Rome', MIDNIGHT - 30 * 60_000)).toMatchObject({
      key: 'chat.limit.day.at',
      vars: { time: '01:00' },
    })
  })

  it('names the limit of a minute, and does not invent a time', () => {
    const minute = reachedLimit(60_000, EVENING)
    expect(limitNote(minute, EVENING, 'it')).toEqual({ key: 'chat.limit.minute', action: 'retry' })
    expect(limitNote({ kind: 'unknown' }, EVENING, 'it').key).toBe('chat.limit.later')
  })

  it('says so once it has started again', () => {
    expect(limitNote(today, MIDNIGHT, 'it').key).toBe('chat.limit.now')
    expect(limitNote(reachedLimit(1, EVENING), EVENING + 1, 'it').key).toBe('chat.limit.now')
  })

  it('every sentence is there in both languages', () => {
    const minute = reachedLimit(1000, EVENING)
    for (const zone of ['Europe/Rome', 'America/New_York'])
      for (const limit of [today, minute, { kind: 'unknown' }] as const)
        for (const now of [EVENING, MIDNIGHT]) hasWords(wordsIn(zone, now, limit))
  })
})

describe('what can be done when nobody can answer', () => {
  it('the hub has nobody for this person: the settings may choose another one, where there is one', () => {
    for (const reason of ['hub-not-configured', 'hub-not-permitted'] as const) {
      expect(unavailableNote(reason, IN_APP).action).toBe('settings')
      expect(unavailableNote(reason, IN_BROWSER).action).toBeNull()
    }
  })

  it('no model for the chat at the hub: nothing is said about the device, which may be able to', () => {
    for (const onWeb of [true, false])
      for (const catalog of catalogs)
        expect(
          catalog[unavailableNote('hub-not-configured', { onWeb, canPick: true }).key],
        ).not.toContain('{{device}}')
  })

  it('nobody here: first the choice, then the model of the hub, and the app last, never in a browser', () => {
    const next = (onWeb: boolean): readonly string[] =>
      catalogs.map((catalog) => {
        const note = unavailableNote('not-supported', { onWeb, canPick: true })
        expect(note.action).toBe('settings')
        return catalog[note.nextKey ?? ''] ?? ''
      })
    const inOrder = [
      /In the settings.*model.*update the app/i,
      /Nelle impostazioni.*modello.*aggiorna l'app/i,
    ]
    inOrder.forEach((order, i) => expect(next(false)[i]).toMatch(order))
    const inBrowser = [/In the settings.*model/, /Nelle impostazioni.*modello/]
    inBrowser.forEach((order, i) => expect(next(true)[i]).toMatch(order))
    for (const text of next(true)) expect(text).not.toMatch(/update|aggiorna/i)
  })
})

describe('who answers', () => {
  it('not known yet is not "nobody"', () => {
    expect(answererOf({ state: 'unknown' })).toEqual({ kind: 'checking' })
  })
  it('an online service is not the hub, before the consent too', () => {
    expect(answererOf({ state: 'consent-needed', reach: 'hub-cloud' })).toEqual({
      kind: 'ready',
      who: 'online',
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
  it('a move made by text that came in above is not the person coming back to the end', () => {
    const up = nextFollow(end, spot(590))
    expect(nextFollow(up, spot(1090, 1500))).toMatchObject({ following: false, offset: 1090 })
    expect(nextFollow(end, spot(1100, 1500)).following).toBe(true)
    // The person's own move there is.
    expect(nextFollow(up, spot(600)).following).toBe(true)
  })
})
