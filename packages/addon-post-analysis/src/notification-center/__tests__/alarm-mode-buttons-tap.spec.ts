/**
 * planning#1550: the mode buttons of an alarm notification, from the transition to the tap, on the
 * real panel. "Current" is what the row froze; what a tap may do is decided on the live alarm.
 *
 * Disarm, one per gate:
 *  - drop `refuseIdleOrStaleArm` -> the same-mode, the no-longer-disarmed and the two delay cases fail;
 *  - take the `outside-schedule` branch out of `armFromButton` -> the schedule cases fail;
 *  - drop `onlyIfUnchanged` from `armFromButton` -> "an arm asked before it" fails;
 *  - drop `currentMode` from the row -> the first describe fails;
 *  - build the modes before Disarm -> "every plain link runs the button it sits on" fails;
 *  - read the panel at mint instead of the row -> "the mode it reports" fails.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AlarmArmMode, NotificationAction } from '@dominevo/types'
import { NcActionRefusedError } from '../action-token.js'
import {
  type AlarmButtonWorld,
  closeAlarmButtonWorlds,
  flush,
  makeAlarmButtonWorld,
  makeAlarmRule,
  PANEL_ID,
  PORCH_OPEN,
  tap,
} from './support/alarm-button-world.js'

const T0 = 1_800_000_000_000

afterEach(async () => {
  await closeAlarmButtonWorlds()
  vi.useRealTimers()
})

/** A panel with a rule on `kinds`, on a clock the case moves. */
async function world(
  kinds: readonly string[],
  config: Record<string, unknown> = {},
): Promise<AlarmButtonWorld> {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date(T0))
  const h = await makeAlarmButtonWorld({
    exitDelaySec: 0,
    entryDelaySec: 20,
    ...config,
  })
  await makeAlarmRule(h.center, ['tgt-phone'], kinds)
  return h
}

/** The buttons of the newest notification. */
async function buttons(h: AlarmButtonWorld): Promise<readonly NotificationAction[]> {
  await flush()
  await h.center.drainNow()
  return h.sends.at(-1)?.notification.actions ?? []
}

function urlOf(actions: readonly NotificationAction[], id: string): string {
  const url = actions.find((a) => a.id === id)?.url
  if (url === undefined) throw new Error(`no ${id} button`)
  return url
}

async function arm(h: AlarmButtonWorld, mode: AlarmArmMode): Promise<void> {
  await h.cap.arm({ deviceId: PANEL_ID, mode })
}

/** The activation schedule of `mode`, one minute long and half an hour away from the clock of the case. */
function closedSchedule(mode: AlarmArmMode) {
  const now = new Date(T0)
  const startMinute = (now.getHours() * 60 + now.getMinutes() + 30) % 1440
  return {
    modeDelays: [
      {
        mode,
        schedule: { windows: [{ days: [now.getDay()], startMinute, endMinute: startMinute + 1 }] },
      },
    ],
  }
}

/** Somebody else moves the alarm while the arm that is running reads the openings. */
function duringTheRead(h: AlarmButtonWorld, move: () => Promise<void>): void {
  let moved = false
  h.panel.setArmGuard({
    openings: async () => {
      if (!moved) {
        moved = true
        await move()
      }
      return { open: [], unknown: [] }
    },
    secureOnArm: () => undefined,
    announceRefusal: () => undefined,
    announceCheckFailed: () => undefined,
  })
}

const OUTSIDE_SCHEDULE = 'Nothing was done: Outside the schedule of this mode — nothing was armed'
const NOT_DISARMED =
  'Nothing was done: The alarm is no longer disarmed — change its mode from the app or from its latest notification'

const SAME_MODE = 'Nothing was done: The alarm is already in this mode — nothing was changed'

describe('which mode a notification calls current', () => {
  it('the mode it reports, on every kind, even when the panel moved on before the push', async () => {
    const h = await world(['alarm-arming'], { exitDelaySec: 30 })
    await arm(h, 'away')
    await flush()
    await h.cap.disarm({ deviceId: PANEL_ID })
    const actions = await buttons(h)
    expect(actions.map((a) => a.id)).toEqual(['alarm-disarm', 'alarm-arm-home', 'alarm-arm-night'])
    expect(actions[0]?.alarm).toEqual({ do: 'disarm', current: 'away' })
  })

  it('a pending and a triggered alarm name the mode they were armed in', async () => {
    const h = await world(['alarm-pending', 'alarm-triggered'])
    await arm(h, 'night')
    await h.cap.trigger({ deviceId: PANEL_ID })
    expect((await buttons(h))[0]?.alarm).toEqual({
      do: 'disarm',
      current: 'night',
    })
    vi.setSystemTime(new Date(T0 + 21_000))
    vi.advanceTimersByTime(1_500)
    expect(h.panel.currentState()).toBe('triggered')
    expect(await buttons(h)).toHaveLength(3)
    expect(h.sends).toHaveLength(2)
    expect(h.sends[1]?.notification.actions?.[0]?.alarm).toEqual({
      do: 'disarm',
      current: 'night',
    })
  })

  it('a refusal never calls the refused mode current: disarmed names none, armed names its own', async () => {
    const h = await world(['alarm-arm-refused'])
    h.open.set('away', [PORCH_OPEN])
    await h.panel.armWith('away')
    const free = await buttons(h)
    expect(free.map((a) => a.id)).toEqual([
      'alarm-arm-anyway',
      'alarm-arm-home',
      'alarm-arm-away',
      'alarm-arm-night',
    ])
    expect(free.map((a) => a.alarm?.current)).toEqual([undefined, undefined, undefined, undefined])
    await arm(h, 'home')
    vi.setSystemTime(new Date(T0 + 1_000))
    await h.panel.armWith('away')
    const armed = await buttons(h)
    expect(armed[0]?.alarm).toEqual({ do: 'arm-anyway', current: 'home' })
    expect(armed.map((a) => a.id)).not.toContain('alarm-arm-home')
  })
})

describe('a tap on a mode', () => {
  it('every plain link runs the button it sits on', async () => {
    const h = await world(['alarm-armed'])
    await arm(h, 'home')
    const ran = (await buttons(h)).map((button) => {
      const id = decodeURIComponent(
        new URL(urlOf([button], button.id)).pathname.split('/').at(-1) ?? '',
      )
      const claim = h.center.actionTokenRegistry.claim(id)
      if (!claim.ok || claim.grant.kind !== 'alarm') throw new Error('not an alarm link')
      return [button.id, claim.grant.actionId, claim.grant.action]
    })
    expect(ran).toEqual([
      ['alarm-disarm', 'alarm-disarm', 'disarm'],
      ['alarm-arm-away', 'alarm-arm-away', 'arm'],
      ['alarm-arm-night', 'alarm-arm-night', 'arm'],
    ])
  })

  it('changes the mode of an armed alarm', async () => {
    const h = await world(['alarm-armed'])
    await arm(h, 'home')
    expect(await tap(h, urlOf(await buttons(h), 'alarm-arm-away'))).toMatch(/^Done:/)
    expect(h.panel.currentState()).toBe('armed_away')
  })

  it('that is the live one does not restart the exit delay, and says so', async () => {
    const h = await world(['alarm-disarmed'], { exitDelaySec: 30 })
    await arm(h, 'home')
    await h.cap.disarm({ deviceId: PANEL_ID })
    const url = urlOf(await buttons(h), 'alarm-arm-home')
    await arm(h, 'home')
    vi.setSystemTime(new Date(T0 + 25_000))
    expect(await tap(h, url)).toBe(SAME_MODE)
    expect(h.panel.currentState()).toBe('arming')
    // The delay that was running is the one that ends.
    vi.setSystemTime(new Date(T0 + 31_000))
    expect(h.panel.currentState()).toBe('armed_home')
  })

  it('that is the live one does not stop the siren', async () => {
    const h = await world(['alarm-armed'], { entryDelaySec: 0 })
    await arm(h, 'home')
    const url = urlOf(await buttons(h), 'alarm-arm-away')
    await arm(h, 'away')
    await h.cap.trigger({ deviceId: PANEL_ID })
    expect(h.panel.currentState()).toBe('triggered')
    expect(await tap(h, url)).toBe(SAME_MODE)
    expect(h.panel.currentState()).toBe('triggered')
  })

  it('offered free on a disarmed alarm does nothing once the alarm is armed or going off', async () => {
    const h = await world(['alarm-disarmed'], { entryDelaySec: 0 })
    await arm(h, 'home')
    await h.cap.disarm({ deviceId: PANEL_ID })
    const actions = await buttons(h)
    await arm(h, 'home')
    await h.cap.trigger({ deviceId: PANEL_ID })
    expect(await tap(h, urlOf(actions, 'alarm-arm-away'))).toBe(
      'Nothing was done: The alarm is no longer disarmed — change its mode from the app or from its latest notification',
    )
    expect(h.panel.currentState()).toBe('triggered')
  })

  it('offered free does nothing during the exit delay of another mode, nor during the entry delay', async () => {
    const h = await world(['alarm-disarmed'], { exitDelaySec: 30, entryDelaySec: 20 })
    const freeHome = async (): Promise<string> => {
      await arm(h, 'night')
      await h.cap.disarm({ deviceId: PANEL_ID })
      return urlOf(await buttons(h), 'alarm-arm-home')
    }
    const first = await freeHome()
    await arm(h, 'away')
    vi.setSystemTime(new Date(T0 + 10_000))
    expect(h.panel.currentState()).toBe('arming')
    expect(await tap(h, first)).toBe(NOT_DISARMED)
    expect(h.panel.currentTarget()).toBe('armed_away')

    const second = await freeHome()
    await arm(h, 'away')
    vi.setSystemTime(new Date(T0 + 50_000))
    await h.cap.trigger({ deviceId: PANEL_ID })
    expect(h.panel.currentState()).toBe('pending')
    expect(await tap(h, second)).toBe(NOT_DISARMED)
    expect(h.panel.currentState()).toBe('pending')
    expect(h.panel.currentTarget()).toBe('armed_away')
  })

  it('offered free never replaces a mode armed while it was reading the openings', async () => {
    const h = await world(['alarm-disarmed'])
    await arm(h, 'night')
    await h.cap.disarm({ deviceId: PANEL_ID })
    const url = urlOf(await buttons(h), 'alarm-arm-home')
    duringTheRead(h, () => arm(h, 'away'))
    expect(await tap(h, url)).toBe(NOT_DISARMED)
    expect(h.panel.currentState()).toBe('armed_away')
  })

  it('offered free gives way to an arm asked before it that lands during its read', async () => {
    const h = await world(['alarm-disarmed'])
    await arm(h, 'night')
    await h.cap.disarm({ deviceId: PANEL_ID })
    const url = urlOf(await buttons(h), 'alarm-arm-home')
    const answers: (() => void)[] = []
    h.panel.setArmGuard({
      openings: () =>
        new Promise((resolve) => {
          answers.push(() => resolve({ open: [], unknown: [] }))
        }),
      secureOnArm: () => undefined,
      announceRefusal: () => undefined,
      announceCheckFailed: () => undefined,
    })
    const earlier = arm(h, 'away')
    const tapped = tap(h, url)
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[0]?.()
    await earlier
    answers[1]?.()
    expect(await tapped).toBe(NOT_DISARMED)
    expect(h.panel.currentState()).toBe('armed_away')
  })

  it('outside the schedule of that mode says that nothing armed, siren or not', async () => {
    const h = await world(['alarm-triggered'], { entryDelaySec: 0, ...closedSchedule('away') })
    await arm(h, 'home')
    await h.cap.trigger({ deviceId: PANEL_ID })
    expect(await tap(h, urlOf(await buttons(h), 'alarm-arm-away'))).toBe(OUTSIDE_SCHEDULE)
    expect(h.panel.currentState()).toBe('triggered')
  })

  it('outside the schedule, an authored arm button and an Arm anyway say so too', async () => {
    const h = await world(['alarm-arm-refused'], closedSchedule('away'))
    const common = { id: 'x', deviceId: PANEL_ID, actionId: 'x', expiresAt: T0 + 1_000 }
    const authored = { ...common, kind: 'device-command', vocabActionId: 'alarm.arm.away' } as const
    await expect(h.center.runGrantedAction(authored)).rejects.toMatchObject({
      why: 'outside-schedule',
    })
    expect(h.panel.currentState()).toBe('disarmed')

    h.open.set('home', [PORCH_OPEN])
    await h.panel.armWith('home')
    const url = urlOf(await buttons(h), 'alarm-arm-anyway')
    await h.panel.applySettings(closedSchedule('home'))
    expect(await tap(h, url)).toBe(OUTSIDE_SCHEDULE)
    expect(h.panel.currentState()).toBe('disarmed')
  })

  it('tells the app why in a word', async () => {
    const h = await world(['alarm-armed'])
    await arm(h, 'home')
    const grant = {
      kind: 'alarm',
      action: 'arm',
      mode: 'home',
      panelDeviceId: PANEL_ID,
      id: 'x',
      deviceId: PANEL_ID,
      actionId: 'alarm-arm-home',
      expiresAt: T0 + 1_000,
    } as const
    const refusal = await h.center.runGrantedAction(grant).catch((err: unknown) => err)
    expect(refusal).toBeInstanceOf(NcActionRefusedError)
    expect(refusal).toMatchObject({ why: 'already-in-mode' })
  })
})
