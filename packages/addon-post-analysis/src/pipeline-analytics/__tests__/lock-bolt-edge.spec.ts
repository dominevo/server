/**
 * The light half of `lock-bolt-edge.heavy.spec.ts` (planning#1702), for the lanes that run on every
 * push: one lock, its door opened and closed on a thrown bolt, from the bus to an ordinary rule and
 * to a rule of the alarm. The other sequences are in the heavy one.
 */
import { NcRuleInputSchema } from '@dominevo/types'
import { afterEach, expect, it, vi } from 'vitest'
import { makeDeviceStateChangedEvent } from '../../__tests__/support/events.js'
import { NotificationCenter } from '../../notification-center/index.js'
import { evaluateRule, subjectFromSensorEvent } from '../../notification-center/rule-engine.js'
import {
  bootSensorWiring,
  SENSOR_WIRING_SENSOR_ID,
  type SensorWiringBooted,
} from './sensor-wiring-harness.js'

const opens = (conditions: Record<string, unknown>) =>
  NcRuleInputSchema.parse({
    name: 'Locks',
    delivery: 'device-event',
    targets: [{ targetId: 't' }],
    conditions: { sensorKinds: ['lock'], sensorTransition: 'raised', ...conditions },
  })
const ORDINARY = opens({})
const ARMED = opens({ deviceState: { deviceId: 900, states: ['armed_night'] } })

let booted: SensorWiringBooted | undefined
afterEach(async () => {
  vi.restoreAllMocks()
  if (booted) await booted.addon.shutdown()
  booted = undefined
})

it('locked, door open, locked: the ordinary rule hears nothing, the armed one hears the door', async () => {
  const heard: { readonly ordinary: boolean; readonly armed: boolean }[] = []
  vi.spyOn(NotificationCenter.prototype, 'onSensorEventPersisted').mockImplementation(
    (ev, marker, edge) => {
      const subject = subjectFromSensorEvent(ev, marker, undefined, edge)
      heard.push({
        ordinary: evaluateRule(ORDINARY, subject).matched,
        armed: evaluateRule(ARMED, subject, () => ['armed_night']).matched,
      })
    },
  )
  booted = await bootSensorWiring({})
  const { bus } = booted
  const lastChangedAt = Date.now() + 1
  const says = (state: string) =>
    bus.bus.emit(
      makeDeviceStateChangedEvent(SENSOR_WIRING_SENSOR_ID, 'lock-control', {
        state,
        boltState: 'locked',
        lastChangedAt,
      }),
    )
  says('locked')
  says('door-open')
  await vi.waitFor(() => expect(heard).toHaveLength(1), { timeout: 5_000 })
  says('locked')
  await vi.waitFor(() => expect(heard).toHaveLength(2), { timeout: 5_000 })
  expect(heard).toEqual([
    { ordinary: false, armed: true },
    { ordinary: false, armed: false },
  ])
})
