/** Automatic (planning#1665): who of an ordered list answers now, and when the walk stops to ask. */
import type { AiAssistCandidate } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type Accepted, type AutomaticMember, nextOf, type WalkAsk } from '../assist/automatic.js'

const NOW = 1_000_000

const candidate = (id: string, over: Partial<AiAssistCandidate> = {}): AiAssistCandidate => ({
  reach: 'hub-cloud',
  destinationId: id,
  provider: id,
  usesYourData: false,
  owner: 'house',
  resting: false,
  restingUntil: null,
  ...over,
})
const online = (id: string, over: Partial<AiAssistCandidate> = {}): AutomaticMember => ({
  ref: `ai:${id}`,
  reach: 'hub-cloud',
  candidate: candidate(id, over),
  languages: null,
})
const atHome = (id: string, languages: readonly string[] | null = null): AutomaticMember => ({
  ref: `ai:${id}`,
  reach: 'hub-local',
  candidate: candidate(id, { reach: 'hub-local' }),
  languages,
})
const yes = (...ids: readonly string[]): Accepted => ({
  reach: 'hub-cloud',
  pairs: ids.map((destinationId) => ({ destinationId, usesYourData: false })),
})
const asked = (over: Partial<WalkAsk> = {}): WalkAsk => ({
  accepted: yes(),
  what: 'text',
  languages: ['en'],
  tried: new Set(),
  onlineAsked: null,
  dayOverMs: null,
  now: NOW,
  ...over,
})
const taken = (members: readonly AutomaticMember[], over: Partial<WalkAsk> = {}) => {
  const step = nextOf(members, asked(over))
  return step.kind === 'take' ? step.member.ref : step
}

describe('the walk over an Automatic list', () => {
  it('takes the first, in the order the administrator gave', () => {
    expect(taken([atHome('a'), online('b')])).toBe('ai:a')
    expect(taken([online('b'), atHome('a')], { accepted: yes('b') })).toBe('ai:b')
  })

  it('never passes over one online the person did not say yes to: it stops, and names them all', () => {
    const members = [online('b'), atHome('a'), online('c')]
    expect(taken(members, { accepted: yes('c') })).toEqual({
      kind: 'consent-needed',
      failure: {
        status: 'consent-needed',
        reach: 'hub-cloud',
        for: 'text',
        destinations: [
          { ...candidate('b'), isNew: true },
          { ...candidate('a', { reach: 'hub-local' }), isNew: false },
          { ...candidate('c'), isNew: false },
        ],
      },
    })
  })

  it('does not ask about one it did not come to', () => {
    expect(taken([atHome('a'), online('b')])).toBe('ai:a')
  })

  it('asks again when the mark moved, in either direction', () => {
    const marked = online('b', { usesYourData: true })
    expect(taken([marked], { accepted: yes('b') })).toMatchObject({ kind: 'consent-needed' })
    const pairs = [{ destinationId: 'b', usesYourData: true }]
    expect(taken([marked], { accepted: { reach: 'hub-cloud', pairs } })).toBe('ai:b')
    expect(taken([online('b')], { accepted: { reach: 'hub-cloud', pairs } })).toMatchObject({
      kind: 'consent-needed',
    })
  })

  it('a yes for the reach alone covers no service that may use what it is sent', () => {
    const accepted: Accepted = { reach: 'hub-cloud', pairs: null }
    expect(taken([online('b')], { accepted })).toBe('ai:b')
    expect(taken([online('b', { usesYourData: true })], { accepted })).toMatchObject({
      kind: 'consent-needed',
      failure: { destinations: [{ destinationId: 'b', isNew: true }] },
    })
  })

  describe('a yes for the reach alone', () => {
    const accepted: Accepted = { reach: 'hub-cloud', pairs: null }
    const tired = online('b', { resting: true, restingUntil: NOW + 5 })

    it('is for one service online: the first of the list, and nobody else when it rests', () => {
      expect(taken([online('b'), online('c')], { accepted })).toBe('ai:b')
      expect(taken([tired, online('c')], { accepted })).toMatchObject({
        kind: 'none',
        failure: { status: 'limit-reached', reason: 'quotas-resting', retryAt: NOW + 5 },
      })
      expect(taken([tired, online('c'), atHome('a')], { accepted })).toBe('ai:a')
    })

    it('stays with the one this run asked, whatever the list says since', () => {
      const run = { accepted, tried: new Set(['ai:b']), onlineAsked: 'b' }
      expect(taken([online('b'), online('c')], run)).toEqual({ kind: 'none', failure: null })
      expect(taken([online('c'), atHome('a')], run)).toBe('ai:a')
      expect(taken([online('c')], run)).toEqual({ kind: 'none', failure: null })
    })

    it('covers another model of that same service', () => {
      const other: AutomaticMember = { ...online('b'), ref: 'ai:b2' }
      expect(taken([online('b'), other], { accepted, tried: new Set(['ai:b']) })).toBe('ai:b2')
    })

    it('is for the first that knows the languages of the run', () => {
      const german: AutomaticMember = { ...online('b'), languages: ['de'] }
      expect(taken([german, online('c')], { accepted })).toBe('ai:c')
    })
  })

  it('stays in the house for whoever accepted only that, whatever was named beside it', () => {
    const accepted: Accepted = { reach: 'hub-local', pairs: yes('b').pairs }
    expect(taken([online('b')], { accepted })).toMatchObject({ kind: 'consent-needed' })
  })

  it('passes over one that rests, and says when the first is back when all of them do', () => {
    const resting = online('b', { resting: true, restingUntil: NOW + 5_000 })
    expect(taken([resting, atHome('a')])).toBe('ai:a')
    const later = online('c', { resting: true, restingUntil: NOW + 9_000 })
    const unsaid = online('d', { resting: true })
    expect(taken([later, unsaid, resting])).toMatchObject({
      kind: 'none',
      failure: {
        status: 'limit-reached',
        reason: 'quotas-resting',
        retryAt: NOW + 5_000,
        retryAfterMs: 5_000,
      },
    })
    expect(taken([unsaid])).toMatchObject({ failure: { retryAt: null, retryAfterMs: null } })
  })

  it('a day that is over leaves the models of the house', () => {
    const accepted = yes('b')
    expect(taken([online('b'), atHome('a')], { accepted, dayOverMs: 7 })).toBe('ai:a')
    expect(taken([online('b')], { accepted, dayOverMs: 7 })).toEqual({
      kind: 'none',
      failure: { status: 'limit-reached', retryAfterMs: 7, limit: 'tokens-per-day' },
    })
  })

  it('passes over one that does not know a language of the run', () => {
    expect(taken([atHome('a', ['de']), atHome('b', ['en-GB'])])).toBe('ai:b')
    expect(taken([atHome('a', ['de'])])).toMatchObject({
      failure: { status: 'unavailable', reason: 'language-not-supported' },
    })
  })

  it('asks nobody twice in one run', () => {
    const tried = new Set(['ai:a'])
    expect(taken([atHome('a'), atHome('b')], { tried })).toBe('ai:b')
    expect(taken([atHome('a')], { tried })).toEqual({ kind: 'none', failure: null })
  })

  it('an empty list is not configured', () => {
    expect(taken([])).toMatchObject({ failure: { reason: 'hub-not-configured' } })
  })
})
