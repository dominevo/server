import { describe, expect, it } from 'vitest'
import { backupScheduleSet, readBackups } from '../mcp/configure-backups.js'
import { withWrites } from './configure-gate-ctx.js'
import { fakeHub } from './ops-fake-hub.js'

const DEST = 'local-backup:nas'

const schedule = {
  id: 'nightly',
  label: 'Nightly settings',
  cron: '0 3 * * *',
  enabled: true,
  locationIds: [DEST],
  retentionCount: 7,
  databases: ['settings', 'events'],
  dataSources: ['db'],
  lastAttemptAt: 10,
  lastSuccessAt: 10,
  nextRunAt: 99,
}

const reads = {
  'backup.listDestinations': [
    {
      id: DEST,
      addonId: 'local-backup',
      subId: 'nas',
      displayName: 'NAS',
      kind: 'filesystem',
      enabled: true,
      retentionCount: 7,
      cron: '0 3 * * *',
      lastSuccessAt: 10,
      lastError: 'disk full',
    },
    {
      id: 'local-backup:off',
      addonId: 'local-backup',
      subId: 'off',
      displayName: 'Off',
      kind: 'filesystem',
      enabled: false,
      retentionCount: 3,
    },
    {
      id: 'local-backup:bare',
      addonId: 'local-backup',
      subId: 'bare',
      displayName: 'Bare',
      kind: 'filesystem',
      enabled: true,
      retentionCount: 5,
    },
  ],
  'backup.listSchedules': [schedule],
  'backup.listRuns': [
    { id: 'r1', state: 'succeeded', requestedAt: 1, finishedAt: 5 },
    { id: 'r2', state: 'failed', requestedAt: 20, finishedAt: 25, error: 'upload refused' },
  ],
  'backup.previewSchedule': (i: { cron: string }) =>
    i.cron.split(' ').length === 5
      ? { ok: true, nextRuns: [1000] }
      : { ok: false, error: 'not a 5-field cron', nextRuns: [] },
  'backup.upsertSchedule': (i: Record<string, unknown>) => ({ ...i, id: i['id'] ?? 'new-id' }),
}

describe('configure_backups (read)', () => {
  it('reports destinations, schedules and the last run result', async () => {
    const { ctx, calls } = fakeHub(reads)
    const out = JSON.stringify(await readBackups(ctx))
    expect(out).toContain('local-backup:nas')
    expect(out).toContain('0 3 * * *')
    expect(out).toContain('disk full')
    expect(out).toContain('upload refused')
    expect(out).toContain('"state":"failed"')
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it('is refused for a credential that is not admin-scoped', async () => {
    const { ctx, calls } = fakeHub(reads, 'protected')
    const out = JSON.stringify(await readBackups(ctx))
    expect(out).toContain('refused')
    expect(calls).toHaveLength(0)
  })
})

describe('configure_backup_schedule_set', () => {
  it('updates the existing schedule of the destination in place, keeping what it carries', async () => {
    const { ctx, calls } = fakeHub(reads)
    const w = withWrites(ctx)
    const args = { destinationId: DEST, cron: '30 2 * * *' }
    const preview = await backupScheduleSet(w, args, undefined)
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    expect(calls.some((c) => c.path === 'backup.upsertSchedule')).toBe(false)
    await backupScheduleSet(w, args, preview.confirm_token)
    expect(calls.find((c) => c.path === 'backup.upsertSchedule')?.input).toEqual({
      id: 'nightly',
      label: 'Nightly settings',
      cron: '30 2 * * *',
      enabled: true,
      locationIds: [DEST],
      retentionCount: 7,
      databases: ['settings', 'events'],
      dataSources: ['db'],
    })
  })

  it('previews the next runs as local date-time with the time zone, not epoch ms', async () => {
    const { ctx } = fakeHub(reads)
    const preview = await backupScheduleSet(
      withWrites(ctx),
      { destinationId: DEST, cron: '30 2 * * *' },
      undefined,
    )
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    const shown = JSON.stringify(preview)
    expect(shown).not.toContain('[1000]')
    expect(shown).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2} [^"]+ \([^"]+\)/)
  })

  it('creates a schedule for a destination that has none', async () => {
    const { ctx, calls } = fakeHub(reads)
    const w = withWrites(ctx)
    const args = { destinationId: 'local-backup:bare', cron: '0 4 * * *' }
    const preview = await backupScheduleSet(w, args, undefined)
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    await backupScheduleSet(w, args, preview.confirm_token)
    expect(calls.find((c) => c.path === 'backup.upsertSchedule')?.input).toMatchObject({
      cron: '0 4 * * *',
      enabled: true,
      locationIds: ['local-backup:bare'],
      retentionCount: 5,
    })
  })

  it('refuses an unknown or disabled destination and a bad cron, writing nothing', async () => {
    const { ctx, calls } = fakeHub(reads)
    const w = withWrites(ctx)
    const problem = async (destinationId: string, cron: string): Promise<string> =>
      JSON.stringify(await backupScheduleSet(w, { destinationId, cron }, undefined))
    expect(await problem('nope', '0 3 * * *')).toMatch(/no such backup destination/)
    expect(await problem('local-backup:off', '0 3 * * *')).toMatch(/disabled/)
    expect(await problem(DEST, 'every night')).toMatch(/not a 5-field cron/)
    expect(calls.some((c) => c.path === 'backup.upsertSchedule')).toBe(false)
  })

  it('asks which schedule when several target the destination', async () => {
    const { ctx } = fakeHub({
      ...reads,
      'backup.listSchedules': [schedule, { ...schedule, id: 'weekly', label: 'Weekly' }],
    })
    const out = JSON.stringify(
      await backupScheduleSet(
        withWrites(ctx),
        { destinationId: DEST, cron: '0 1 * * *' },
        undefined,
      ),
    )
    expect(out).toContain('nightly')
    expect(out).toContain('weekly')
    expect(out).toMatch(/scheduleId/)
  })
})
