/**
 * `alarm-panel.arm` answers `void`, so an arm that armed nothing can only be said by throwing
 * (planning#1622). The CODE is what a client reads: it crosses the process hop and the hub's tRPC
 * formatter, which the class does not. Drives the real device, and the real step runner for what
 * an automation makes of it.
 *
 * Disarm check: return instead of throwing on `outside-schedule` in `registerAlarmCap` -> the
 * first, third and both step cases fail.
 */
import { type RunnableStep, readErrorI18n, runSteps, zoneOnlySite } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { NcAlarmPanelDevice } from '../alarm-panel-device.js'
import { makePanelContext, type NcTestLogLine, TEST_PANEL_ID } from './panel-test-context.js'

const ALL_WEEK = [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 1439 }]

/** `away` may be armed only on a holiday; `home` has no schedule. */
function panelWithSchedule(postTriggeredAction: 'rearmAfter' | 'disableAfter' = 'rearmAfter') {
  const logs: NcTestLogLine[] = []
  const { ctx, cap } = makePanelContext(
    {
      exitDelaySec: 0,
      entryDelaySec: 0,
      triggeredDurationSec: 60,
      postTriggeredAction,
      modeDelays: [{ mode: 'away', schedule: { windows: ALL_WEEK, modes: { holiday: true } } }],
    },
    logs,
  )
  const panel = new NcAlarmPanelDevice(ctx)
  const setHoliday = (holiday: boolean): void =>
    panel.setScheduleSiteSource(() => ({
      ...zoneOnlySite('UTC'),
      modes: { season: 'summer', holiday, nextChangeAtMs: null },
    }))
  setHoliday(false)
  return { panel, cap: cap(), logs, setHoliday }
}

async function errorOf(attempt: Promise<void>): Promise<unknown> {
  try {
    await attempt
    return null
  } catch (err: unknown) {
    return err
  }
}

describe('alarm-panel.arm outside the schedule of the mode (planning#1622)', () => {
  it('throws with its own code and a sentence, and arms nothing', async () => {
    const h = panelWithSchedule()
    const err = await errorOf(h.cap.arm({ deviceId: TEST_PANEL_ID, mode: 'away' }))
    expect(readErrorI18n(err)).toEqual({
      code: 'alarm.outside-schedule',
      params: { mode: 'away' },
    })
    expect(err instanceof Error ? err.message : '').toBe(
      'Nothing was armed: this mode is outside its schedule.',
    )
    expect(h.panel.currentState()).toBe('disarmed')
  })

  it('arms inside the schedule, and a mode with none, as before', async () => {
    const h = panelWithSchedule()
    h.setHoliday(true)
    await h.cap.arm({ deviceId: TEST_PANEL_ID, mode: 'away' })
    expect(h.panel.currentState()).toBe('armed_away')
    await h.cap.arm({ deviceId: TEST_PANEL_ID, mode: 'home' })
    expect(h.panel.currentState()).toBe('armed_home')
  })

  it('throws when another mode is armed: that one stays', async () => {
    const h = panelWithSchedule()
    await h.cap.arm({ deviceId: TEST_PANEL_ID, mode: 'home' })
    const err = await errorOf(h.cap.arm({ deviceId: TEST_PANEL_ID, mode: 'away' }))
    expect(readErrorI18n(err)?.code).toBe('alarm.outside-schedule')
    expect(h.panel.currentState()).toBe('armed_home')
  })

  it('says nothing when the alarm is already in that mode: it IS armed', async () => {
    const h = panelWithSchedule()
    h.setHoliday(true)
    await h.cap.arm({ deviceId: TEST_PANEL_ID, mode: 'away' })
    h.setHoliday(false)
    await expect(h.cap.arm({ deviceId: TEST_PANEL_ID, mode: 'away' })).resolves.toBeUndefined()
    expect(h.panel.currentState()).toBe('armed_away')
  })

  it('throws when the siren is due to end in disarm: the alarm will not stay in that mode', async () => {
    const h = panelWithSchedule('disableAfter')
    h.setHoliday(true)
    await h.cap.arm({ deviceId: TEST_PANEL_ID, mode: 'away' })
    await h.cap.trigger({ deviceId: TEST_PANEL_ID })
    expect(h.panel.currentState()).toBe('triggered')
    h.setHoliday(false)
    const err = await errorOf(h.cap.arm({ deviceId: TEST_PANEL_ID, mode: 'away' }))
    expect(readErrorI18n(err)?.code).toBe('alarm.outside-schedule')
  })

  it('an arm overtaken during the openings check has a code of its own', async () => {
    const h = panelWithSchedule()
    let answer: () => void = () => undefined
    h.panel.setArmGuard({
      openings: () =>
        new Promise((resolve) => {
          answer = () => resolve({ open: [], unknown: [] })
        }),
      secureOnArm: () => undefined,
      announceRefusal: () => undefined,
      announceCheckFailed: () => undefined,
    })
    const attempt = errorOf(h.cap.arm({ deviceId: TEST_PANEL_ID, mode: 'home' }))
    await h.cap.disarm({ deviceId: TEST_PANEL_ID })
    answer()
    expect(readErrorI18n(await attempt)?.code).toBe('alarm.changed-meanwhile')
    expect(h.panel.currentState()).toBe('disarmed')
  })
})

describe('an automation step that arms outside the schedule', () => {
  const run = async (continueOnError: boolean) => {
    const h = panelWithSchedule()
    const ran: string[] = []
    const step = (name: string): RunnableStep => ({
      meta: { kind: 'cap' },
      run: async () => {
        ran.push(name)
      },
    })
    const arm: RunnableStep = {
      meta: { kind: 'cap', cap: 'alarm-panel', method: 'arm', deviceId: TEST_PANEL_ID },
      ...(continueOnError ? { continueOnError } : {}),
      run: () => h.cap.arm({ deviceId: TEST_PANEL_ID, mode: 'away' }),
    }
    const result = await runSteps([step('before'), arm, step('after')], {
      pathPrefix: 'steps',
      isAborted: () => false,
      abortReason: 'aborted',
      now: () => 1_000,
      onFailure: () => undefined,
    })
    return { result, ran }
  }

  it('reads as failed with the reason; the step before it ran, the step after it did not', async () => {
    const { result, ran } = await run(false)
    expect(result.failed).toBe(true)
    expect(ran).toEqual(['before'])
    expect(result.steps).toMatchObject([
      { outcome: 'ok' },
      { outcome: 'error', message: 'Nothing was armed: this mode is outside its schedule.' },
      { outcome: 'not-run', message: 'an earlier step failed' },
    ])
  })

  it('a step marked to continue is on the trace as failed and the rest runs', async () => {
    const { result, ran } = await run(true)
    expect(result.failed).toBe(false)
    expect(ran).toEqual(['before', 'after'])
    expect(result.steps[1]).toMatchObject({
      outcome: 'failed-continued',
      message: 'Nothing was armed: this mode is outside its schedule.',
    })
  })
})
