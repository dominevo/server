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
  failedDestinationIds: [],
  hadFailure: false,
}

describe('the alert of a scheduled backup that did not fully land', () => {
  it('a failed run raises one alert naming the schedule, a short reason and the last good backup', async () => {
    const h = harness()
    await h.alerts.report({
      ...base,
      error: `archive build stalled\nat 9 bytes ${'x'.repeat(600)}`,
      lastGoodAt: Date.parse('2026-12-16T03:00:00.000Z'),
    })
    expect(h.raised).toHaveLength(1)
    const [alert] = h.raised
    expect(alert?.id).toBe(scheduledBackupAlertId('s1'))
    expect(alert?.severity).toBe('error')
    expect(alert?.title).toContain('nightly')
    expect(alert?.message).toContain('archive build stalled at 9 bytes')
    expect(alert?.message).not.toContain('\n')
    expect(alert?.message.length).toBeLessThan(400)
    expect(alert?.message).toContain('Last good backup: 2026-12-16T03:00:00.000Z')
  })

  it('says so when no good backup is on record', async () => {
    const h = harness()
    await h.alerts.report({ ...base, error: 'boom' })
    expect(h.raised[0]?.message).toContain('No good backup of this schedule is on record')
  })

  it('a run that reached only some destinations alerts too, naming the ones that refused', async () => {
    const h = harness()
    await h.alerts.report({ ...base, failedDestinationIds: ['backups:smb'] })
    expect(h.raised).toHaveLength(1)
    expect(h.raised[0]?.severity).toBe('warning')
    expect(h.raised[0]?.message).toContain('backups:smb')
  })

  it('a clean run raises nothing and closes nothing when nothing was open', async () => {
    const h = harness()
    await h.alerts.report(base)
    expect(h.raised).toEqual([])
    expect(h.cleared).toEqual([])
  })

  it('the next clean run closes the alert this schedule left open', async () => {
    const h = harness()
    await h.alerts.report({ ...base, error: 'boom' })
    await h.alerts.report(base)
    expect(h.cleared).toEqual([scheduledBackupAlertId('s1')])
  })

  it('a clean run after a restart still closes it when the schedule carried a lastError', async () => {
    const h = harness()
    await h.alerts.report({ ...base, hadFailure: true })
    expect(h.cleared).toEqual([scheduledBackupAlertId('s1')])
  })

  it('an alert that cannot be raised is logged and never throws', async () => {
    const h = harness({ failRaise: true })
    await expect(h.alerts.report({ ...base, error: 'boom' })).resolves.toBeUndefined()
    expect(h.log).toHaveBeenCalledWith(
      'scheduled backup: the alert could not be updated',
      expect.objectContaining({ meta: expect.objectContaining({ scheduleId: 's1' }) }),
    )
  })

  it('an alert that cannot be closed is logged and never throws', async () => {
    const h = harness({ failClear: true })
    await expect(h.alerts.report({ ...base, hadFailure: true })).resolves.toBeUndefined()
    expect(h.log).toHaveBeenCalled()
  })
})
