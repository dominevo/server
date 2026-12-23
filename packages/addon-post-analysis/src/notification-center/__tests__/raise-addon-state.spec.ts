/**
 * planning#1504: what the roster says about the addon behind a raised row.
 *
 * Disarm: answer gone from one read, or for an addon that was never listed -> the tests named
 * after those cases fail.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcRaiseAddonState, type NcAddonRosterEntry } from '../raise/addon-state.js'

type Answer = readonly NcAddonRosterEntry[] | Error

function stateOver(answers: Answer[]): NcRaiseAddonState {
  return new NcRaiseAddonState({
    logger: makeSilentLogger(),
    now: () => 1,
    listAddons: async () => {
      const next = answers.length > 1 ? answers.shift() : answers[0]
      if (next === undefined || next instanceof Error) throw next ?? new Error('no answer')
      return next
    },
  })
}

const AGENDA = { id: 'agenda', name: 'Agenda' }
const OTHER = { id: 'weather', name: 'Weather' }

describe('the source of a raise', () => {
  it('is named by the roster, by its id when the roster does not list it, and unknown when unread', async () => {
    expect(await stateOver([[AGENDA]]).describe('agenda')).toEqual({ name: 'Agenda', listed: true })
    expect(await stateOver([[OTHER]]).describe('agenda')).toEqual({ name: 'agenda', listed: false })
    expect(await stateOver([new Error('down')]).describe('agenda')).toEqual({
      name: 'agenda',
      listed: null,
    })
    expect(await stateOver([[]]).describe('agenda')).toEqual({ name: 'agenda', listed: null })
  })

  it('is gone only when it was listed and two fresh reads both answer without it', async () => {
    expect(await stateOver([[OTHER]]).isGone('agenda', true)).toBe(true)
  })

  it('is not gone on one read without it', async () => {
    expect(await stateOver([[OTHER], [AGENDA, OTHER]]).isGone('agenda', true)).toBe(false)
    expect(await stateOver([[OTHER], new Error('down')]).isGone('agenda', true)).toBe(false)
  })

  it('is not gone when it was never listed, or the roster cannot say', async () => {
    expect(await stateOver([[OTHER]]).isGone('agenda', false)).toBe(false)
    expect(await stateOver([[OTHER]]).isGone('agenda', undefined)).toBe(false)
    expect(await stateOver([new Error('down')]).isGone('agenda', true)).toBe(false)
    expect(await stateOver([[]]).isGone('agenda', true)).toBe(false)
    expect(await stateOver([[AGENDA]]).isGone('agenda', true)).toBe(false)
  })
})
