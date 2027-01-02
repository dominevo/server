// @vitest-environment node
/** "Off again when the source ends", through a running automation (planning#1826). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AREA_UNREAD_LIMIT_MS } from '../area-presence.js'
import { AutomationRecipeSchema } from '../recipe.js'
import { runAutomation } from '../run/run-automation.js'
import { FakeHost, turn } from './fake-host.js'

const SENSOR = 5
const DOOR = 6
const LAMP = 616
const MIN = 60_000
const WAIT_S = 45
const START = 10_000_000

const becomes = (deviceId: number, cap: string, fieldPath: string) => ({
  kind: 'device-becomes',
  deviceId,
  cap,
  fieldPath,
  becomes: true,
})

const recipe = (whenSourceEnds: boolean, twoSources = false) =>
  AutomationRecipeSchema.parse({
    when: {
      kind: 'any',
      children: [
        becomes(SENSOR, 'motion', 'detected'),
        ...(twoSources ? [becomes(DOOR, 'contact', 'open')] : []),
      ],
    },
    actions: [
      {
        kind: 'command',
        target: { kind: 'devices', ids: [LAMP] },
        actionId: 'switch.on',
        onFor: { seconds: WAIT_S, ...(whenSourceEnds ? { whenSourceEnds: true } : {}) },
      },
    ],
    runMode: { mode: 'queued', max: 5 },
  })

const stored = (host: FakeHost): void => {
  host.answers.set('coreBlocks.getAutomationRunState', {
    lastRunStartedAt: null,
    traces: [],
    onForHolds: [{ deviceId: LAMP, cap: 'switch', deadline: START + 20 * 60 * MIN }],
  })
}

describe('on for, until the source ends', () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }))
  afterEach(() => void vi.useRealTimers())

  function setup(on = false) {
    const host = new FakeHost('b', START)
    const lamp = (value: boolean): void => {
      host.slices.set(`${LAMP}|switch`, { on: value })
      host.emit('device.state-changed', { deviceId: LAMP }, LAMP)
    }
    host.slices.set(`${LAMP}|switch`, { on })
    host.slices.set(`${SENSOR}|motion`, { detected: false })
    host.slices.set(`${DOOR}|contact`, { open: false })
    host.answers.set('deviceManager.listAll', [
      { id: LAMP, type: 'light', role: null, disabled: false },
    ])
    const sent = (): readonly unknown[] =>
      host.inputsOf('switch.setState').map((input) => Object(input)['on'])
    /** What the lamp was told, applied to it. */
    const obey = async (): Promise<void> => {
      await turn(1_000)
      const last = sent().at(-1)
      if (typeof last === 'boolean') lamp(last)
      await turn(1_000)
    }
    const report = (deviceId: number, cap: string, slice: object): void => {
      host.slices.set(`${deviceId}|${cap}`, slice)
      host.emit('device.state-changed', { deviceId }, deviceId)
    }
    return {
      host,
      lamp,
      sent,
      obey,
      motion: (detected: boolean) => report(SENSOR, 'motion', { detected }),
      door: (open: boolean) => report(DOOR, 'contact', { open }),
    }
  }

  it('motion that lasts longer than the time keeps the light on; off the time after it ends', async () => {
    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(2_000)
    r.motion(true)
    await r.obey()
    expect(r.sent()).toEqual([true])
    expect(r.host.inputsOf('timedRun.turnOnFor')).toEqual([])
    await turn(10 * MIN)
    expect(r.sent()).toEqual([true])
    r.motion(false)
    await turn((WAIT_S - 5) * 1000)
    expect(r.sent()).toEqual([true])
    // the report itself starts the wait: it is not counted from the next periodic read
    await turn(6_000)
    expect(r.sent()).toEqual([true, false])
    stop()
  })

  it('new motion during the wait starts it over', async () => {
    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(2_000)
    r.motion(true)
    await r.obey()
    r.motion(false)
    await turn(30_000)
    r.motion(true)
    await turn(2 * MIN)
    expect(r.sent()).toEqual([true])
    r.motion(false)
    await turn((WAIT_S - 5) * 1000)
    expect(r.sent()).toEqual([true])
    await turn(6_000)
    expect(r.sent()).toEqual([true, false])
    stop()
  })

  it('without the choice the hub is asked for the time, and nothing is held here', async () => {
    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(false))
    await turn(2_000)
    r.motion(true)
    await r.obey()
    await turn(10 * MIN)
    r.motion(false)
    await turn(10 * MIN)
    expect(r.host.inputsOf('timedRun.turnOnFor')).toEqual([{ deviceId: LAMP, seconds: WAIT_S }])
    expect(r.sent()).toEqual([])
    stop()
  })

  it('a light a person turned on is left alone, and one switched off by hand stays off', async () => {
    const before = setup(true)
    const stopBefore = runAutomation(before.host.host(), recipe(true))
    await turn(2_000)
    before.motion(true)
    await before.obey()
    before.motion(false)
    await turn(10 * MIN)
    expect(before.sent()).toEqual([])
    expect(before.host.inputsOf('timedRun.turnOnFor')).toEqual([])
    stopBefore()

    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(2_000)
    r.motion(true)
    await r.obey()
    r.lamp(false)
    await turn(1_000)
    r.motion(false)
    await turn(10 * MIN)
    expect(r.sent()).toEqual([true])
    stop()
  })

  it('two sources: it ends only when both are at rest', async () => {
    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(true, true))
    await turn(2_000)
    r.motion(true)
    await r.obey()
    r.door(true)
    await turn(MIN)
    r.motion(false)
    await turn(10 * MIN)
    expect(r.sent()).toEqual([true])
    r.door(false)
    await turn((WAIT_S - 5) * 1000)
    expect(r.sent()).toEqual([true])
    await turn(6_000)
    expect(r.sent()).toEqual([true, false])
    stop()
  })

  it('a source that cannot be read, or is offline, is not at rest, but only for so long', async () => {
    for (const lose of ['silent', 'offline']) {
      const r = setup()
      const stop = runAutomation(r.host.host(), recipe(true))
      await turn(2_000)
      r.motion(true)
      await r.obey()
      if (lose === 'silent') r.host.slices.delete(`${SENSOR}|motion`)
      else {
        // the last thing it said before it went away is "no motion"
        r.host.slices.set(`${SENSOR}|device-status`, { online: false })
        r.motion(false)
      }
      await turn(AREA_UNREAD_LIMIT_MS - MIN)
      expect(r.sent()).toEqual([true])
      await turn(2 * MIN)
      expect(r.sent()).toEqual([true, false])
      stop()
    }
  })

  it('a source that comes back is read again: the wait runs from there', async () => {
    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(2_000)
    r.motion(true)
    await r.obey()
    r.host.slices.set(`${SENSOR}|device-status`, { online: false })
    await turn(10 * MIN)
    r.host.slices.set(`${SENSOR}|device-status`, { online: true })
    await turn(10 * MIN)
    expect(r.sent()).toEqual([true])
    r.motion(false)
    await turn((WAIT_S + 2) * 1000)
    expect(r.sent()).toEqual([true, false])
    stop()
  })

  it('never longer than the device may be on, with motion all the time', async () => {
    const r = setup()
    // a siren: ten minutes at most
    r.host.answers.set('deviceManager.listAll', [
      { id: LAMP, type: 'switch', role: 'siren', disabled: false },
    ])
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(2_000)
    r.motion(true)
    await r.obey()
    await turn(9 * MIN)
    expect(r.sent()).toEqual([true])
    await turn(2 * MIN)
    expect(r.sent()).toEqual([true, false])
    stop()
  })

  it('after a restart with motion still there it goes on waiting, and still ends', async () => {
    const r = setup(true)
    stored(r.host)
    r.host.slices.set(`${SENSOR}|motion`, { detected: true })
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(30 * MIN)
    expect(r.sent()).toEqual([])
    r.motion(false)
    await turn((WAIT_S + 2) * 1000)
    expect(r.sent()).toEqual([false])
    stop()
  })

  it('after a restart with the source already at rest, the read at start is enough', async () => {
    const r = setup(true)
    stored(r.host)
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn((WAIT_S - 5) * 1000)
    expect(r.sent()).toEqual([])
    await turn(10_000)
    expect(r.sent()).toEqual([false])
    stop()
  })

  it('a hold left by a link that no longer waits for its source ends within the fixed time', async () => {
    const r = setup(true)
    stored(r.host)
    r.host.slices.set(`${SENSOR}|motion`, { detected: true })
    const stop = runAutomation(r.host.host(), recipe(false))
    await turn(2 * MIN)
    expect(r.sent()).toEqual([false])
    stop()
  })

  it('stopping leaves no timer behind', async () => {
    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(2_000)
    r.motion(true)
    await r.obey()
    stop()
    await turn(MIN)
    expect(r.host.timers.size).toBe(0)
  })
})
