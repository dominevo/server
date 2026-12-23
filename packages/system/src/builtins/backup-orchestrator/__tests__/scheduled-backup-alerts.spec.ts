import type { Alert } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  ScheduledBackupAlerts,
  type ScheduledBackupOutcome,
  scheduledBackupAlertId,
} from '../scheduled-backup-alerts.js'

function harness(options?: { failRaise?: boolean; failClear?: boolean }) {
  const raised: Alert[] = []
  const cleared: string[] = []
  const log = vi.fn()
  const alerts = new ScheduledBackupAlerts({
    raise: async (alert) => {
      if (options?.failRaise) throw new Error('alerts offline')
      raised.push(alert)
    },
    clear: async (id) => {
      if (options?.failClear) throw new Error('alerts offline')
      cleared.push(id)
    },
    log,
    now: () => 1_700_000_000_000,
  })
  return { alerts, raised, cleared, log }
}

const base: ScheduledBackupOutcome = {
  scheduleId: 's1',
  label: 'nightly',
  failedDestinations: [],
}

describe('the alert of a scheduled backup that did not fully land', () => {
  it('a failed run raises one alert with a plain reason per kind and the last good backup', async () => {
    const h = harness()
    await h.alerts.report({
      ...base,
      failure: 'stalled',
      lastGoodAt: Date.parse('2026-12-16T03:00:00.000Z'),
    })
    expect(h.raised).toHaveLength(1)
    const [alert] = h.raised
    expect(alert?.id).toBe(scheduledBackupAlertId('s1'))
    expect(alert?.severity).toBe('error')
    expect(alert?.title).toContain('nightly')
    expect(alert?.message).toContain('stopped making progress')
    expect(alert?.message).toContain('Last good backup: 2026-12-16T03:00:00.000Z')
  })

  it.each([
    ['no-destination', 'No destination accepted the archive'],
    ['other', 'the hub log has the details'],
  ] as const)('the %s kind has its own plain text', async (failure, text) => {
    const h = harness()
    await h.alerts.report({ ...base, failure })
    expect(h.raised[0]?.message).toContain(text)
    expect(h.raised[0]?.message).toContain('No good backup of this schedule is on record')
  })

  it('a run that reached only some destinations alerts too, naming the ones that refused', async () => {
    const h = harness()
    await h.alerts.report({ ...base, failedDestinations: ['NAS share'] })
    expect(h.raised[0]?.severity).toBe('warning')
    expect(h.raised[0]?.message).toContain('NAS share')
  })

  it('every clean run asks to close the schedule alert, independent of what this process remembers', async () => {
    const h = harness()
    await h.alerts.report(base)
    expect(h.raised).toEqual([])
    expect(h.cleared).toEqual([scheduledBackupAlertId('s1')])
  })

  it('an alert that cannot be raised or closed is logged and never throws', async () => {
    for (const options of [{ failRaise: true }, { failClear: true }]) {
      const h = harness(options)
      const outcome = options.failRaise ? { ...base, failure: 'other' as const } : base
      await expect(h.alerts.report(outcome)).resolves.toBeUndefined()
      expect(h.log).toHaveBeenCalledWith(
        'scheduled backup: the alert could not be updated',
        expect.objectContaining({ meta: expect.objectContaining({ scheduleId: 's1' }) }),
      )
    }
  })
})
