/**
 * What a person's stop of a camera never silences (planning#1504), through the real centre and the
 * real alarm panel: a rule that sets off the alarm through a condition on an armed state, and a danger.
 *
 * Disarm: drop `ruleAutoTriggersAlarm` from `isSnoozeExempt` -> the armed cases fail; drop
 * `isSafetyRow` or the linked set from `silencingSets` -> the sensor cases fail.
 */
import type { SensorEvent } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makePanelContext, TEST_PANEL_ID } from '../alarm/__tests__/panel-test-context.js'
import { NcAlarmPanelDevice } from '../alarm/alarm-panel-device.js'
import { ncAlarmPanelPort } from '../alarm/alarm-panel-port.js'
import type { NcTargetRef } from '../dispatcher.js'
import { cameraIdentities, event, type Harness, makeHarness, rule } from './grouped-harness.js'

const ADMIN = { userId: 'admin-42', isAdmin: true }
const SENSOR = 700
const ALICE = {
  userId: 'alice',
  isAdmin: false,
  features: [],
  viewableDevices: [104, 105, SENSOR],
}
const PHONE = { addonId: 'notifiers', kind: 'ntfy', enabled: true }
const TARGETS: readonly NcTargetRef[] = [
  { ...PHONE, id: 'alice-phone', name: 'a', ownerUserId: 'alice' },
  { ...PHONE, id: 'bob-phone', name: 'b', ownerUserId: 'bob' },
  {
    ...PHONE,
    id: 'family',
    name: 'f',
    kind: 'notifier-group',
    memberIds: ['alice-phone', 'bob-phone'],
  },
]

const harnesses: Harness[] = []
const panels: NcAlarmPanelDevice[] = []

afterEach(async () => {
  for (const panel of panels.splice(0)) panel.stopCountdown()
  await Promise.all(harnesses.splice(0).map(({ center }) => center.stop()))
})

async function boot(overrides: Record<string, unknown>): Promise<Harness> {
  const h = makeHarness({
    targets: TARGETS,
    startAt: Date.now(),
    listDeviceIdentities: async () => cameraIdentities(104, 105, SENSOR),
  })
  harnesses.push(h)
  await h.center.start({ evaluation: true })
  await h.center.whenHydrated()
  await h.center.buildProvider().createRule({
    caller: ADMIN,
    rule: rule({
      groupingSec: undefined,
      throttle: { cooldownSec: 0, scope: 'rule-device' },
      targets: [{ targetId: 'alice-phone' }, { targetId: 'bob-phone' }],
      ...overrides,
    }),
  })
  return h
}

async function armed(h: Harness): Promise<NcAlarmPanelDevice> {
  const { ctx } = makePanelContext(
    { exitDelaySec: 0, entryDelaySec: 0, triggeredDurationSec: 300 },
    [],
  )
  const panel = new NcAlarmPanelDevice(ctx)
  panels.push(panel)
  h.center.setAlarmPanel(ncAlarmPanelPort(panel))
  panel.setPublishHook((publish) => h.center.onAlarmPublish(publish))
  await panel.armWith('night')
  return panel
}

function stop(h: Harness, ...deviceIds: readonly number[]) {
  const provider = h.center.buildProvider()
  return Promise.all(
    deviceIds.map((deviceId) =>
      provider.setMyDeviceStop({ deviceId, stopped: true, caller: ALICE }),
    ),
  )
}

/** Let the evaluation chain and the drain run, then close every grouping window. */
async function deliverAll(h: Harness): Promise<void> {
  await h.settle()
  await h.tick(Date.now() + 1_000)
  await h.tick(Date.now() + 120_000)
  await h.tick(Date.now() + 121_000)
}

const reached = (h: Harness): readonly string[] =>
  [...new Set(h.sends.map((s) => s.targetId))].toSorted()

const ARMED_GATE = {
  conditions: {
    classes: ['person'],
    deviceState: { deviceId: TEST_PANEL_ID, states: ['armed_night', 'triggered'] },
  },
}

describe('a rule that sets off the alarm through a condition on an armed state', () => {
  it('reaches the person who stopped the camera, and the line says why', async () => {
    const h = await boot(ARMED_GATE)
    const panel = await armed(h)
    await stop(h, 104)
    h.center.onObjectEventPersisted(event({ deviceId: 104, timestamp: Date.now() }))
    await deliverAll(h)

    expect(panel.currentState()).toBe('triggered')
    expect(reached(h)).toEqual(['alice-phone', 'bob-phone'])
    const lines = h.linesOf('a stopped camera still notifies: alarm rules are never silenced')
    expect(lines[0]?.tags).toEqual({ deviceId: 104 })
  })

  it('is not silenced by that person’s snooze either', async () => {
    const h = await boot(ARMED_GATE)
    await armed(h)
    await h.center.buildProvider().createSnooze({
      caller: ALICE,
      snooze: { scope: 'device', deviceId: 104, durationMinutes: 60, global: false, summary: true },
    })
    h.center.onObjectEventPersisted(event({ deviceId: 104, timestamp: Date.now() }))
    await deliverAll(h)
    expect(reached(h)).toEqual(['alice-phone', 'bob-phone'])
  })

  it('one message for several cameras is sent, whichever of them the person stopped', async () => {
    for (const stopped of [[104], [104, 105]]) {
      const h = await boot({ ...ARMED_GATE, groupingSec: 20 })
      await armed(h)
      await stop(h, ...stopped)
      const timestamp = Date.now()
      h.center.onObjectEventPersisted(event({ deviceId: 104, trackId: 'a', timestamp }))
      h.center.onObjectEventPersisted(event({ deviceId: 105, trackId: 'b', timestamp }))
      await deliverAll(h)
      expect(reached(h)).toEqual(['alice-phone', 'bob-phone'])
    }
  })

  it('reaches every member of a group', async () => {
    const h = await boot({ ...ARMED_GATE, targets: [{ targetId: 'family' }] })
    await armed(h)
    await stop(h, 104)
    h.center.onObjectEventPersisted(event({ deviceId: 104, timestamp: Date.now() }))
    await deliverAll(h)
    expect(h.sends.length).toBeGreaterThan(0)
    for (const send of h.sends)
      expect(send.notification.metadata).not.toHaveProperty('stoppedMembers')
  })
})

describe('a sensor linked to several cameras', () => {
  function opened(h: Harness, kind: 'flood' | 'contact', cameras: readonly number[]): void {
    const now = Date.now()
    const value =
      kind === 'flood'
        ? { detected: true, lastChangedAt: now }
        : { entryOpen: true, lastChangedAt: now }
    const sensorEvent: SensorEvent = {
      id: `${kind}-1`,
      deviceId: cameras[0] ?? SENSOR,
      sourceDeviceId: SENSOR,
      kind,
      value,
      timestamp: now,
    }
    h.center.onSensorEvent({
      event: sensorEvent,
      linkedCameraIds: cameras,
      rowCameraIds: cameras,
    })
  }
  const sensorRule = { delivery: 'device-event', conditions: { sensorKinds: ['flood', 'contact'] } }

  it('a water leak reaches the person who stopped its cameras and the sensor itself', async () => {
    for (const cameras of [[104, 105], [104]]) {
      const h = await boot(sensorRule)
      await stop(h, 104, 105, SENSOR)
      opened(h, 'flood', cameras)
      await deliverAll(h)
      expect(reached(h)).toEqual(['alice-phone', 'bob-phone'])
    }
  })

  it('a door is judged on the sensor or on all its cameras, never on the first one', async () => {
    for (const [stopped, silent] of [
      [[104], false],
      [[104, 105], true],
      [[SENSOR], true],
    ] as const) {
      const h = await boot(sensorRule)
      await stop(h, ...stopped)
      opened(h, 'contact', [104, 105])
      await deliverAll(h)
      expect(reached(h)).toEqual(silent ? ['bob-phone'] : ['alice-phone', 'bob-phone'])
    }
  })
})
