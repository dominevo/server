/**
 * The quick control of a linked device, read off the device vocabulary.
 *
 * Disarm: break a family `pick`, flip a `confirm`, or return a direction for an
 * unknown state and the matching case fails.
 */
import { findVocabAction } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { QUICK_CONTROL_ACTION_IDS, quickControlOf, runnableControl } from '../quick-control.js'

const status = (cap: string, value: unknown) => (c: string) => (c === cap ? value : undefined)

describe('quick control', () => {
  const CAP_OF_PREFIX: Readonly<Record<string, string>> = {
    lock: 'lock-control',
  }

  it.each(QUICK_CONTROL_ACTION_IDS)('%s resolves to a vocabulary action a tap can run', (id) => {
    const prefix = id.split('.')[0] ?? ''
    expect(findVocabAction(id)).toBeDefined()
    expect(runnableControl([CAP_OF_PREFIX[prefix] ?? prefix], id)).not.toBeNull()
  })

  it('a known lock state names the opposite direction, with a confirm', () => {
    const view = quickControlOf(['lock-control'], status('lock-control', { state: 'locked' }))
    expect(view).toMatchObject({
      family: 'lock',
      state: { known: true, value: 'locked' },
      control: { actionId: 'lock.unlock' },
      confirm: true,
    })
  })

  it('an unknown state is unknown, never off, and has no direction', () => {
    for (const [caps, cap] of [
      [['lock-control'], 'lock-control'],
      [['cover'], 'cover'],
      [['siren'], 'siren'],
    ] as const) {
      const view = quickControlOf(caps, status(cap, null))
      expect(view?.state).toEqual({ known: false })
      expect(view?.control).toBeNull()
    }
  })

  it('a switch toggles without confirm, even while its state is unknown', () => {
    const view = quickControlOf(['switch'], status('switch', undefined))
    expect(view).toMatchObject({
      family: 'switch',
      state: { known: false },
      control: { actionId: 'switch.toggle' },
      confirm: false,
    })
  })

  it('confirm families are exactly lock, cover, siren', () => {
    const confirmed = [
      ['lock-control', { state: 'locked' }],
      ['cover', { state: 'closed' }],
      ['siren', { active: false }],
      ['switch', { on: true }],
      ['button', {}],
    ].flatMap(([cap, value]) => {
      const view = quickControlOf([String(cap)], status(String(cap), value))
      return view !== null && view.confirm ? [view.family] : []
    })
    expect(confirmed).toEqual(['lock', 'cover', 'siren'])
  })

  it('an alarm panel has no quick control and none of its actions is runnable', () => {
    // Arming through the panel provider would skip the alarm arm path (guard on open
    // sensors, delays, state machine, attribution); the alarm is not driven from here.
    expect(quickControlOf(['alarm-panel'], status('alarm-panel', { state: 'disarmed' }))).toBeNull()
    expect(
      quickControlOf(['alarm-panel'], status('alarm-panel', { state: 'armed_away' })),
    ).toBeNull()
    expect(runnableControl(['alarm-panel'], 'alarm.arm.away')).toBeNull()
    expect(runnableControl(['alarm-panel'], 'alarm.disarm')).toBeNull()
    expect(QUICK_CONTROL_ACTION_IDS.some((id) => id.startsWith('alarm.'))).toBe(false)
  })

  it('a direction of another family is not runnable on a device', () => {
    expect(runnableControl(['switch'], 'lock.unlock')).toBeNull()
    expect(runnableControl(['switch'], 'nope')).toBeNull()
  })
})
