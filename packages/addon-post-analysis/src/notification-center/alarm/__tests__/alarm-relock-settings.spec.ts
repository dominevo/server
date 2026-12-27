/** The "lock again every N minutes" lists, from the store and back (D1296). */
import { describe, expect, it } from 'vitest'
import { planDeviceRepoint } from '../../device-repoint.js'
import { snapshot } from '../../__tests__/device-prune-fixtures.js'
import { NcAlarmPanelDevice } from '../alarm-panel-device.js'
import {
  relockEveryAfterPatch,
  relockEveryFromPersisted,
  relockEveryMoved,
} from '../alarm-relock-settings.js'
import { makePanelContext } from './panel-test-context.js'

const FRONT = 501
const BACK = 502
const night = (...locks: readonly { deviceId: number; minutes: number }[]) => ({
  mode: 'night' as const,
  locks: [...locks],
})

describe('the persisted lists', () => {
  it('drops what this release cannot trust, and keeps the rest', () => {
    expect(
      relockEveryFromPersisted([
        { mode: 'nowhere', locks: [{ deviceId: FRONT, minutes: 30 }] },
        { mode: 'home', locks: [{ deviceId: FRONT, minutes: 1 }] },
        night({ deviceId: FRONT, minutes: 30 }),
        'garbage',
      ]),
    ).toEqual([night({ deviceId: FRONT, minutes: 30 })])
    expect(relockEveryFromPersisted(undefined)).toEqual([])
  })

  it('a patch that says nothing about them leaves them alone', () => {
    expect(relockEveryAfterPatch([night({ deviceId: FRONT, minutes: 30 })], {})).toBeNull()
  })
})

describe('the panel', () => {
  it('a profile keeps its own intervals, and switching profile switches them', async () => {
    const { ctx } = makePanelContext({}, [])
    const panel = new NcAlarmPanelDevice(ctx)
    const first = panel.profilesView().activeId
    await panel.applySettings({ relockEveryEdit: { mode: 'night', deviceId: FRONT, minutes: 30 } })
    const created = await panel.createProfile({
      name: 'Holiday',
      newId: 'holiday',
      source: { kind: 'defaults' },
    })
    const holiday = created.items.find((p) => p.name === 'Holiday')?.id ?? ''
    await panel.activateProfile(holiday)
    await panel.applySettings({ relockEvery: [night({ deviceId: BACK, minutes: 60 })] })
    await panel.activateProfile(first)
    expect(panel.settings().relockEvery).toEqual([night({ deviceId: FRONT, minutes: 30 })])
    await panel.activateProfile(holiday)
    expect(panel.settings().relockEvery).toEqual([night({ deviceId: BACK, minutes: 60 })])
    panel.stopCountdown()
  })
})

describe('a lock that becomes another device', () => {
  const alarm = (locks: readonly { deviceId: number; minutes: number }[]) => ({
    nonBlocking: [],
    blocking: [],
    secureOnArmOff: [],
    relockEvery: [night(...locks)],
    announceTargets: [],
    excluded: [],
  })

  it('takes its interval along', () => {
    const plan = planDeviceRepoint(
      snapshot({ alarm: alarm([{ deviceId: FRONT, minutes: 30 }]) }),
      FRONT,
      BACK,
    )
    expect(plan.alarm?.relockEvery).toEqual([night({ deviceId: BACK, minutes: 30 })])
  })

  it('and the target keeps its own when it has one', () => {
    const moved = relockEveryMoved(
      [night({ deviceId: FRONT, minutes: 30 }, { deviceId: BACK, minutes: 60 })],
      FRONT,
      BACK,
    )
    expect(moved).toEqual({
      next: [night({ deviceId: BACK, minutes: 60 })],
      outcome: 'merged',
    })
  })
})
