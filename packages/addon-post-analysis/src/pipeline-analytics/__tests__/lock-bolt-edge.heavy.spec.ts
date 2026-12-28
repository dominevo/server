/**
 * "When it opens" is about the BOLT (planning#1702). A linked door contact replaces the lock's
 * `state` with `door-open`, and every opening of the door was told as an opening of the lock.
 *
 * From the bus to the rules: the slices are the ones the hub sends for a lock with a linked
 * contact (`state` replaced, the lock's own word in `boltState`, `lastChangedAt` the bolt's), and
 * what is asserted is which rules fire on each. The rule gated on an armed panel is the alarm's:
 * it hears the door exactly as before.
 */
import { NcRuleInputSchema } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeDeviceStateChangedEvent } from '../../__tests__/support/events.js'
import { NotificationCenter } from '../../notification-center/index.js'
import { evaluateRule, subjectFromSensorEvent } from '../../notification-center/rule-engine.js'
import {
  bootSensorWiring,
  SENSOR_WIRING_SENSOR_ID,
  type SensorWiringBooted,
} from './sensor-wiring-harness.js'

const LOCK_ID = SENSOR_WIRING_SENSOR_ID
const PANEL = 900

const rule = (conditions: Record<string, unknown>) =>
  NcRuleInputSchema.parse({
    name: 'Locks',
    delivery: 'device-event',
    targets: [{ targetId: 't' }],
    conditions: { sensorKinds: ['lock'], ...conditions },
  })
const ARMED = { deviceState: { deviceId: PANEL, states: ['armed_night'] } }
const RULES = {
  opens: rule({ sensorTransition: 'raised' }),
  locks: rule({ sensorTransition: 'cleared' }),
  every: rule({}),
  armedOpens: rule({ sensorTransition: 'raised', ...ARMED }),
  armedEvery: rule(ARMED),
} as const
type RuleName = keyof typeof RULES

/** What the hub sends: the word, and the bolt's own when a contact is linked. */
type Slice = readonly [state: string, bolt?: string]

describe('which rules hear a lock whose door contact is linked', () => {
  let booted: SensorWiringBooted | undefined

  afterEach(async () => {
    vi.restoreAllMocks()
    if (booted) await booted.addon.shutdown()
    booted = undefined
  })

  /** Which rules fired on each slice after the first one, which is how the lock was found. */
  async function walk(slices: readonly Slice[]): Promise<readonly (readonly RuleName[])[]> {
    let fired: RuleName[] = []
    vi.spyOn(NotificationCenter.prototype, 'onSensorEventPersisted').mockImplementation(
      (ev, marker, edge) => {
        const subject = subjectFromSensorEvent(ev, marker, undefined, edge)
        const names: readonly RuleName[] = ['opens', 'locks', 'every', 'armedOpens', 'armedEvery']
        fired.push(
          ...names.filter(
            (name) => evaluateRule(RULES[name], subject, () => ['armed_night']).matched,
          ),
        )
      },
    )
    booted = await bootSensorWiring({})
    const { bus } = booted
    // The bolt's own stamp moves with the bolt only.
    let stamp = Date.now()
    let bolt = ''
    const out: (readonly RuleName[])[] = []
    for (const [state, own] of slices) {
      const word = own ?? state
      if (word !== bolt) stamp += 1
      bolt = word
      fired = []
      bus.bus.emit(
        makeDeviceStateChangedEvent(LOCK_ID, 'lock-control', {
          state,
          lastChangedAt: stamp,
          ...(own !== undefined ? { boltState: own } : {}),
        }),
      )
      await new Promise<void>((resolve) => setTimeout(resolve, 150))
      out.push(fired)
    }
    return out.slice(1)
  }

  const LOCKED: Slice = ['locked', 'locked']
  const UNLOCKED: Slice = ['unlocked', 'unlocked']
  const OPEN_BOLT_IN: Slice = ['door-open', 'unlocked']
  const OPEN_BOLT_OUT: Slice = ['door-open', 'locked']

  it('the door opened and closed on a locked bolt: only the alarm hears it', async () => {
    expect(await walk([LOCKED, OPEN_BOLT_OUT, LOCKED])).toEqual([
      ['every', 'armedOpens', 'armedEvery'],
      ['every'],
    ])
  })

  it('unlocked, the door opened and closed, locked: one opening, one locking', async () => {
    expect(await walk([LOCKED, UNLOCKED, OPEN_BOLT_IN, UNLOCKED, LOCKED])).toEqual([
      ['opens', 'every', 'armedOpens', 'armedEvery'],
      ['every', 'armedEvery'],
      ['every', 'armedEvery'],
      ['locks', 'every'],
    ])
  })

  it('unlocked while the door reads open: told then, and not again when the door closes', async () => {
    expect(await walk([LOCKED, OPEN_BOLT_OUT, OPEN_BOLT_IN, UNLOCKED])).toEqual([
      ['every', 'armedOpens', 'armedEvery'],
      ['opens'],
      ['every', 'armedEvery'],
    ])
  })

  it('locked while the door reads open: told then, and not again when the door closes', async () => {
    expect(await walk([LOCKED, UNLOCKED, OPEN_BOLT_IN, OPEN_BOLT_OUT, LOCKED])).toEqual([
      ['opens', 'every', 'armedOpens', 'armedEvery'],
      ['every', 'armedEvery'],
      ['locks'],
      ['every'],
    ])
  })

  it('two real openings with the door used in between are two', async () => {
    const told = await walk([
      LOCKED,
      UNLOCKED,
      OPEN_BOLT_IN,
      UNLOCKED,
      LOCKED,
      OPEN_BOLT_OUT,
      OPEN_BOLT_IN,
    ])
    expect(told.filter((names) => names.includes('opens'))).toHaveLength(2)
  })

  it('a hub that does not send the bolt: the door is no opening, the unlock is told at the close', async () => {
    const DOOR: Slice = ['door-open']
    expect(
      (await walk([['locked'], DOOR, ['locked'], DOOR, ['unlocked']])).map((names) =>
        names.includes('opens'),
      ),
    ).toEqual([false, false, false, true])
  })
})
