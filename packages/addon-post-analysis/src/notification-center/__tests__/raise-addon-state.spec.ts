/**
 * planning#1504: what the roster says about the addon behind a raised row.
 *
 * Disarm, one per gate:
 *  - answer gone from the first read without it, or from two reads taken together -> "is not
 *    gone the first time" fails;
 *  - keep the first-absent mark when the addon is listed again -> "an addon that came back" fails;
 *  - answer gone for an addon that was never listed -> "never listed" fails;
 *  - read the roster on every question -> "one roster read serves" fails.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import {
  NcRaiseAddonState,
  RAISE_ROSTER_FRESH_MS,
  RAISE_SOURCE_GONE_CONFIRM_MS,
  type NcAddonRosterEntry,
} from '../raise/addon-state.js'

type Answer = readonly NcAddonRosterEntry[] | Error

interface Roster {
  readonly state: NcRaiseAddonState
  now: number
  answer: Answer
  reads: number
}

function rosterOf(answer: Answer): Roster {
  const roster: Roster = {
    now: 1_000_000,
    answer,
    reads: 0,
    state: new NcRaiseAddonState({
      logger: makeSilentLogger(),
      now: () => roster.now,
      listAddons: async () => {
        roster.reads += 1
        if (roster.answer instanceof Error) throw roster.answer
        return roster.answer
      },
    }),
  }
  return roster
}

const AGENDA = { id: 'agenda', name: 'Agenda' }
const OTHER = { id: 'weather', name: 'Weather' }

describe('the source of a raise', () => {
  it('is named by the roster, by its id when the roster does not list it, and unknown when unread', async () => {
    expect(await rosterOf([AGENDA]).state.describe('agenda')).toEqual({
      name: 'Agenda',
      listed: true,
    })
    expect(await rosterOf([OTHER]).state.describe('agenda')).toEqual({
      name: 'agenda',
      listed: false,
    })
    expect(await rosterOf(new Error('down')).state.describe('agenda')).toEqual({
      name: 'agenda',
      listed: null,
    })
    expect(await rosterOf([]).state.describe('agenda')).toEqual({ name: 'agenda', listed: null })
  })

  it('is not gone the first time it is absent, only once a later fresh read still lacks it', async () => {
    const roster = rosterOf([OTHER])
    expect(await roster.state.isGone('agenda', true)).toBe(false)
    // Asked again at once, and again short of the wait: one sighting is not a removal.
    expect(await roster.state.isGone('agenda', true)).toBe(false)
    expect(roster.reads).toBe(1)
    roster.now += RAISE_SOURCE_GONE_CONFIRM_MS - 1
    expect(await roster.state.isGone('agenda', true)).toBe(false)
    // The wait is measured between the two roster READS, not between the questions.
    roster.now += RAISE_ROSTER_FRESH_MS
    expect(await roster.state.isGone('agenda', true)).toBe(true)
    expect(roster.reads).toBe(3)
  })

  it('an addon that came back in between starts over', async () => {
    const roster = rosterOf([OTHER])
    expect(await roster.state.isGone('agenda', true)).toBe(false)
    roster.now += RAISE_SOURCE_GONE_CONFIRM_MS / 2
    roster.answer = [AGENDA, OTHER]
    expect(await roster.state.isGone('agenda', true)).toBe(false)
    roster.now += RAISE_SOURCE_GONE_CONFIRM_MS
    roster.answer = [OTHER]
    expect(await roster.state.isGone('agenda', true)).toBe(false)
    roster.now += RAISE_SOURCE_GONE_CONFIRM_MS
    expect(await roster.state.isGone('agenda', true)).toBe(true)
  })

  it('a roster that cannot be read after the first absence says nothing', async () => {
    const roster = rosterOf([OTHER])
    expect(await roster.state.isGone('agenda', true)).toBe(false)
    roster.now += RAISE_SOURCE_GONE_CONFIRM_MS
    roster.answer = new Error('down')
    expect(await roster.state.isGone('agenda', true)).toBe(false)
    roster.answer = []
    expect(await roster.state.isGone('agenda', true)).toBe(false)
  })

  it('is not gone when it was never listed, or the roster cannot say', async () => {
    for (const wasListed of [false, undefined]) {
      const roster = rosterOf([OTHER])
      expect(await roster.state.isGone('agenda', wasListed)).toBe(false)
      roster.now += RAISE_SOURCE_GONE_CONFIRM_MS
      expect(await roster.state.isGone('agenda', wasListed)).toBe(false)
      expect(roster.reads).toBe(0)
    }
    expect(await rosterOf(new Error('down')).state.isGone('agenda', true)).toBe(false)
    expect(await rosterOf([]).state.isGone('agenda', true)).toBe(false)
    expect(await rosterOf([AGENDA]).state.isGone('agenda', true)).toBe(false)
  })

  it('one roster read serves every question asked within a few seconds, and at the same time', async () => {
    const roster = rosterOf([AGENDA, OTHER])
    await Promise.all([
      roster.state.isGone('agenda', true),
      roster.state.isGone('weather', true),
      roster.state.isGone('agenda', true),
    ])
    expect(roster.reads).toBe(1)
    roster.now += RAISE_ROSTER_FRESH_MS - 1
    await roster.state.isGone('agenda', true)
    expect(roster.reads).toBe(1)
    roster.now += 1
    await roster.state.isGone('agenda', true)
    expect(roster.reads).toBe(2)
  })
})
