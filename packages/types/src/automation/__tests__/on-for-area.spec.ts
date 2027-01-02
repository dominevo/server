// @vitest-environment node
/** "Off again when the area is empty", through a running automation (planning#1710). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AREA_UNREAD_LIMIT_MS } from '../area-presence.js'
import { AutomationRecipeSchema } from '../recipe.js'
import { runAutomation } from '../run/run-automation.js'
import { FakeHost, turn } from './fake-host.js'

const CAMERA = 9
const LAMP = 616
const MIN = 60_000

const turnOn = (whenAreaEmpty: boolean) => ({
  kind: 'command',
  target: { kind: 'devices', ids: [LAMP] },
  actionId: 'switch.on',
  onFor: { seconds: 120, ...(whenAreaEmpty ? { whenAreaEmpty: true } : {}) },
})

const recipe = (
  whenAreaEmpty: boolean,
  zones: readonly string[] | null = ['gate'],
  more: readonly object[] = [],
) =>
  AutomationRecipeSchema.parse({
    when: {
      kind: 'any',
      children: [
        {
          kind: 'detection',
          deviceIds: [CAMERA],
          subjects: [{ macro: 'person' }],
          ...(zones === null ? {} : { zones }),
        },
        {
          kind: 'device-becomes',
          deviceId: 5,
          cap: 'motion',
          fieldPath: 'detected',
          becomes: true,
        },
      ],
    },
    actions: [turnOn(whenAreaEmpty), ...more],
  })

describe('on for, until the area is empty', () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }))
  afterEach(() => void vi.useRealTimers())

  function setup(on = false) {
    const host = new FakeHost('b', 10_000_000)
    const now = (): number => 10_000_000 + performance.now()
    let inside: number | null = 0
    const lamp = (value: boolean): void => {
      host.slices.set(`${LAMP}|switch`, { on: value })
      host.emit('device.state-changed', { deviceId: LAMP }, LAMP)
    }
    host.slices.set(`${LAMP}|switch`, { on })
    host.slices.set('5|motion', { detected: false })
    host.answers.set('deviceManager.listAll', [
      { id: LAMP, type: 'light', role: null, disabled: false },
    ])
    /** The camera counts again, every second, as many as `inside`; null: it answers nothing. */
    const looking = setInterval(() => {
      host.answers.set(
        `zoneAnalytics.getCurrentSnapshot|${CAMERA}`,
        inside === null
          ? null
          : {
              ts: now(),
              zones: [{ zoneId: 'gate', byClass: { person: inside } }],
              frame: { totalObjects: inside, transientObjects: inside, standingObjects: 0 },
            },
      )
    }, 1_000)
    const sent = (): readonly unknown[] =>
      host.inputsOf('switch.setState').map((input) => Object(input)['on'])
    /** What the lamp was told, applied to it. */
    const obey = async (): Promise<void> => {
      await turn(1_000)
      const last = sent().at(-1)
      if (typeof last === 'boolean') lamp(last)
      await turn(1_000)
    }
    return {
      host,
      lamp,
      sent,
      obey,
      people: (n: number | null) => {
        inside = n
      },
      enter: async (trackId: string) => {
        host.emit('pipeline-analytics.track-lifecycle', {
          deviceId: CAMERA,
          trackId,
          phase: 'start',
          bestClassName: 'person',
          bestConfidence: 0.9,
          zonesVisited: ['gate'],
        })
        await obey()
      },
      end: () => clearInterval(looking),
    }
  }

  it('stays on while somebody is there, and goes off the asked time after it is empty', async () => {
    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(2_000)
    r.people(1)
    await r.enter('t1')
    expect(r.sent()).toEqual([true])
    await turn(60 * MIN)
    expect(r.sent()).toEqual([true])
    r.people(0)
    await turn(1.5 * MIN)
    expect(r.sent()).toEqual([true])
    await turn(MIN)
    expect(r.sent()).toEqual([true, false])
    stop()
    r.end()
  })

  it('without the choice the hub is asked for the time, and nothing is held here (D1315)', async () => {
    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(false))
    await turn(2_000)
    r.people(1)
    await r.enter('t1')
    await turn(60 * MIN)
    expect(r.host.inputsOf('timedRun.turnOnFor')).toEqual([{ deviceId: LAMP, seconds: 120 }])
    expect(r.sent()).toEqual([])
    stop()
    r.end()
  })

  it('what was on before is left on, and what is switched off by hand stays off', async () => {
    const before = setup(true)
    const stopBefore = runAutomation(before.host.host(), recipe(true))
    await turn(2_000)
    await before.enter('t1')
    await turn(10 * MIN)
    expect(before.sent()).toEqual([])
    stopBefore()
    before.end()

    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(2_000)
    r.people(1)
    await r.enter('t1')
    r.lamp(false)
    await turn(1_000)
    r.people(0)
    await turn(10 * MIN)
    expect(r.sent()).toEqual([true])
    stop()
    r.end()
  })

  it('a camera that answers nothing, or is offline, is not an empty area, but only for so long', async () => {
    for (const lose of ['silent', 'offline']) {
      const r = setup()
      const stop = runAutomation(r.host.host(), recipe(true))
      await turn(2_000)
      r.people(1)
      await r.enter('t1')
      r.people(lose === 'silent' ? null : 0)
      if (lose === 'offline') r.host.slices.set(`${CAMERA}|device-status`, { online: false })
      await turn(AREA_UNREAD_LIMIT_MS - MIN)
      expect(r.sent()).toEqual([true])
      await turn(2 * MIN)
      expect(r.sent()).toEqual([true, false])
      stop()
      r.end()
    }
  })

  it('never longer than the device may be on, with somebody there all the time', async () => {
    const r = setup()
    // a siren: ten minutes at most
    r.host.answers.set('deviceManager.listAll', [
      { id: LAMP, type: 'switch', role: 'siren', disabled: false },
    ])
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(2_000)
    r.people(1)
    await r.enter('t1')
    await turn(9 * MIN)
    expect(r.sent()).toEqual([true])
    await turn(2 * MIN)
    expect(r.sent()).toEqual([true, false])
    stop()
    r.end()
  })

  it('a source with no area holds for the fixed time', async () => {
    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(2_000)
    r.host.slices.set('5|motion', { detected: true })
    r.host.emit('device.state-changed', { deviceId: 5 }, 5)
    await r.obey()
    expect(r.sent()).toEqual([true])
    r.people(1)
    await turn(3 * MIN)
    expect(r.sent()).toEqual([true, false])
    stop()
    r.end()
  })

  it('after a restart the wait starts again and still ends', async () => {
    const r = setup(true)
    r.host.answers.set('coreBlocks.getAutomationRunState', {
      lastRunStartedAt: null,
      traces: [],
      onForHolds: [{ deviceId: LAMP, cap: 'switch', deadline: 10_000_000 + 20 * 60 * MIN }],
    })
    r.people(1)
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(30 * MIN)
    expect(r.sent()).toEqual([])
    r.people(0)
    await turn(3 * MIN)
    expect(r.sent()).toEqual([false])
    stop()
    r.end()
  })

  it('a hold left by a link that no longer waits for the area ends within the fixed time', async () => {
    const r = setup(true)
    r.host.answers.set('coreBlocks.getAutomationRunState', {
      lastRunStartedAt: null,
      traces: [],
      onForHolds: [{ deviceId: LAMP, cap: 'switch', deadline: 10_000_000 + 20 * 60 * MIN }],
    })
    r.people(1)
    const stop = runAutomation(r.host.host(), recipe(false))
    await turn(3 * MIN)
    expect(r.sent()).toEqual([false])
    stop()
    r.end()
  })

  it('a hold left when the last camera left the link ends within the fixed time', async () => {
    const r = setup(true)
    r.host.answers.set('coreBlocks.getAutomationRunState', {
      lastRunStartedAt: null,
      traces: [],
      onForHolds: [{ deviceId: LAMP, cap: 'switch', deadline: 10_000_000 + 20 * 60 * MIN }],
    })
    r.people(1)
    // the step still says "when the area is empty", and no source has an area
    const stop = runAutomation(r.host.host(), recipe(true, null))
    await turn(3 * MIN)
    expect(r.sent()).toEqual([false])
    stop()
    r.end()
  })

  describe('with a timed off of the hub on the same device (D1315)', () => {
    const timed = (r: ReturnType<typeof setup>, activeUntil: number | null) =>
      r.host.answers.set('timedRun.getStatus', { activeUntil })
    const released = (r: ReturnType<typeof setup>) => r.host.inputsOf('timedRun.releaseOff')

    it('area second: it takes the light over, and the light waits for the empty area', async () => {
      const r = setup(true)
      timed(r, 10_000_000 + MIN)
      r.host.answers.set('timedRun.releaseOff', { released: true })
      const stop = runAutomation(r.host.host(), recipe(true))
      await turn(2_000)
      r.people(1)
      await r.enter('t1')
      expect(released(r)).toEqual([{ deviceId: LAMP }])
      // on already: nothing is sent, and the hold was stored before the deadline was dropped
      expect(r.sent()).toEqual([])
      const order = r.host.calls.map(({ what }) => what)
      const stored = r.host.calls.findIndex(
        ({ what, input }) =>
          what.startsWith('coreBlocks.') && Object(Object(input)['onForHolds'])['length'] === 1,
      )
      expect(stored).toBeGreaterThan(-1)
      expect(stored).toBeLessThan(order.indexOf('timedRun.releaseOff'))
      await turn(30 * MIN)
      expect(r.sent()).toEqual([])
      r.people(0)
      await turn(3 * MIN)
      expect(r.sent()).toEqual([false])
      stop()
      r.end()
    })

    it('a timed off that fired meanwhile: the light is turned on again, and still goes off', async () => {
      const r = setup(true)
      timed(r, 10_000_000 + 2_000)
      let answer: (value: object) => void = () => undefined
      r.host.answers.set(
        'timedRun.releaseOff',
        new Promise((resolve) => {
          answer = resolve
        }),
      )
      const stop = runAutomation(r.host.host(), recipe(true))
      await turn(2_000)
      r.people(1)
      await r.enter('t1')
      expect(released(r)).toHaveLength(1)
      // the lamp reports the timer's off while the timer is still being asked
      r.lamp(false)
      await turn(1_000)
      answer({ released: false })
      await r.obey()
      expect(r.sent()).toEqual([true])
      await turn(30 * MIN)
      expect(r.sent()).toEqual([true])
      r.people(0)
      await turn(3 * MIN)
      expect(r.sent()).toEqual([true, false])
      stop()
      r.end()
    })

    it('a timed off that cannot be dropped stays: nothing is left on for ever', async () => {
      const r = setup(true)
      timed(r, 10_000_000 + MIN)
      r.host.refused.add('timedRun.releaseOff')
      const stop = runAutomation(r.host.host(), recipe(true))
      await turn(2_000)
      r.people(1)
      await r.enter('t1')
      expect(r.host.inputsOf('error: on-for: the timed off')).toHaveLength(1)
      r.people(0)
      await turn(3 * MIN)
      expect(r.sent()).toEqual([false])
      stop()
      r.end()
    })

    it('area first: a time asked by the same automation is ignored', async () => {
      const r = setup()
      const stop = runAutomation(r.host.host(), recipe(true, ['gate'], [turnOn(false)]))
      await turn(2_000)
      r.people(1)
      await r.enter('t1')
      await turn(30 * MIN)
      expect(r.sent()).toEqual([true])
      expect(r.host.inputsOf('timedRun.turnOnFor')).toEqual([])
      r.people(0)
      await turn(3 * MIN)
      expect(r.sent()).toEqual([true, false])
      stop()
      r.end()
    })

    it('switched off by hand, a time asked by the same automation turns it on again', async () => {
      const r = setup()
      const DOOR = 77
      const doorIs = {
        kind: 'device-is',
        deviceId: DOOR,
        cap: 'contact',
        fieldPath: 'open',
        operator: 'eq',
        value: true,
      }
      r.host.slices.set(`${DOOR}|contact`, { open: false })
      const byDoor = AutomationRecipeSchema.parse({
        ...recipe(true),
        actions: [
          {
            kind: 'choose',
            branches: [{ if: doorIs, steps: [turnOn(false)] }],
            else: [turnOn(true)],
          },
        ],
      })
      const stop = runAutomation(r.host.host(), byDoor)
      await turn(2_000)
      r.people(1)
      await r.enter('t1')
      expect(r.sent()).toEqual([true])
      // the watch of a hold that ended by hand goes at its next look, not at once
      r.lamp(false)
      r.host.slices.set(`${DOOR}|contact`, { open: true })
      await r.enter('t2')
      expect(r.host.inputsOf('timedRun.turnOnFor')).toEqual([{ deviceId: LAMP, seconds: 120 }])
      stop()
      r.end()
    })
  })

  it('an area that was deleted never starts it, and never widens to the whole picture', async () => {
    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(true, ['deleted']))
    await turn(2_000)
    await r.enter('t1')
    expect(r.sent()).toEqual([])
    stop()
    r.end()
  })

  it('stopping leaves no timer behind', async () => {
    const r = setup()
    const stop = runAutomation(r.host.host(), recipe(true))
    await turn(2_000)
    r.people(1)
    await r.enter('t1')
    stop()
    r.end()
    await turn(MIN)
    expect(r.host.timers.size).toBe(0)
  })
})
