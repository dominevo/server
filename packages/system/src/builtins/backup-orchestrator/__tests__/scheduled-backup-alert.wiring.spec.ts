/**
 * The WIRING of the scheduled-backup alert: a due schedule whose run fails
 * must reach `alerts.emit` through the real addon, and an alerts cap that
 * throws must not change what the schedule records.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { AddonContext, DataStoreDatabase, IScopedLogger, RecordsAccess } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SqliteSettingsBackend } from '../../sqlite-storage/sqlite-settings-backend.js'
import { BackupOrchestratorAddon } from '../backup-orchestrator.addon.js'
import { makeBackupRecords } from './support/backup-records.js'

interface ScheduleWire {
  readonly id: string
  readonly lastAttemptAt?: number
  readonly lastSuccessAt?: number
  readonly lastError?: string
}

interface BackupProvider {
  readonly listRuns: () => Promise<readonly unknown[]>
  readonly listSchedules: () => Promise<readonly ScheduleWire[]>
  readonly upsertSchedule: (input: {
    label: string
    cron: string
    enabled: boolean
    locationIds: readonly string[]
    retentionCount: number
    databases?: readonly DataStoreDatabase[]
  }) => Promise<ScheduleWire>
}

function makeLogger(info: ReturnType<typeof vi.fn>): IScopedLogger {
  const noop = vi.fn()
  const logger = { debug: noop, info, warn: noop, error: noop, child: () => logger }
  return logger as unknown as IScopedLogger
}

interface Probes {
  readonly ctx: AddonContext
  readonly writeSnapshot: ReturnType<typeof vi.fn>
  readonly beginUpload: ReturnType<typeof vi.fn>
  readonly info: ReturnType<typeof vi.fn>
  readonly emit: ReturnType<typeof vi.fn>
}

function makeCtx(
  dataDir: string,
  settings: SqliteSettingsBackend,
  owned: readonly DataStoreDatabase[],
  records: RecordsAccess,
): Probes {
  const writeSnapshot = vi.fn(async () => {
    throw new Error('snapshot refused (spec)')
  })
  const beginUpload = vi.fn(async () => ({ uploadId: 'up-1' }))
  const info = vi.fn()
  const emit = vi.fn(async () => undefined)
  const ctx = {
    id: 'backup-orchestrator',
    logger: makeLogger(info),
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => undefined) },
    addonConfig: {},
    dataDir,
    nodeDataDir: dataDir,
    records,
    kernel: {
      localNodeId: 'hub',
      capabilityRegistry: {
        getSingleton: (name: string) => (name === 'settings-store' ? settings : null),
      },
    },
    settings: {
      readAddonStore: vi.fn(async () => ({})),
      writeAddonStore: vi.fn(async () => undefined),
    },
    api: {
      alerts: {
        emit: { mutate: emit },
        update: { mutate: vi.fn(async () => undefined) },
      },
      databaseSnapshot: {
        listDatabases: {
          query: vi.fn(async () => ({
            databases: owned.map((databaseId) => ({
              databaseId,
              livePath: path.join(dataDir, `${databaseId}.db`),
            })),
          })),
        },
        writeSnapshot: { mutate: writeSnapshot },
      },
      storage: {
        listLocations: {
          query: vi.fn(async () => [
            {
              id: 'backups:default',
              type: 'backups',
              displayName: 'default',
              providerId: 'filesystem-storage',
              config: {},
              enabled: true,
              isSystem: false,
              createdAt: 1,
              updatedAt: 1,
            },
          ]),
        },
        beginUpload: { mutate: beginUpload },
        writeChunk: { mutate: vi.fn(async () => undefined) },
        finalizeUpload: { mutate: vi.fn(async () => undefined) },
        abortUpload: { mutate: vi.fn(async () => undefined) },
        delete: { mutate: vi.fn(async () => undefined) },
        exists: { query: vi.fn(async () => false) },
        read: { query: vi.fn(async () => ({ dataBase64: '' })) },
        write: { mutate: vi.fn(async () => undefined) },
      },
    },
  } as unknown as AddonContext
  return { ctx, writeSnapshot, beginUpload, info, emit }
}

describe('a due scheduled backup that fails (alert wiring)', () => {
  let dataDir = ''
  let addon: BackupOrchestratorAddon | null = null

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-sched-alert-'))
  })

  afterEach(async () => {
    await addon?.shutdown()
    addon = null
    vi.useRealTimers()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  async function boot(): Promise<Probes & BackupProvider> {
    const settings = new SqliteSettingsBackend(':memory:')
    await settings.initialize()
    // The owner owns `events` and refuses its snapshot: the run fails.
    const probes = makeCtx(
      dataDir,
      settings,
      ['settings', 'events'],
      (await makeBackupRecords()).records,
    )
    addon = new BackupOrchestratorAddon()
    const result = await addon.initialize(probes.ctx)
    const registrations = (
      Array.isArray(result) ? result : (result?.providers ?? [])
    ) as ReadonlyArray<{ readonly provider: BackupProvider }>
    const first = registrations[0]
    if (!first) throw new Error('backup-orchestrator registered no provider')
    await first.provider.upsertSchedule({
      label: 'weekly',
      cron: '* * * * *',
      enabled: true,
      locationIds: ['backups:default'],
      retentionCount: 4,
      databases: ['events', 'history'],
    })
    return { ...probes, ...first.provider }
  }

  it('raises one alert naming the schedule and the reason', async () => {
    const h = await boot()
    await vi.advanceTimersByTimeAsync(61_000)
    await vi.waitFor(() => expect(h.emit).toHaveBeenCalledTimes(1))
    const alert = h.emit.mock.calls[0]?.[0]
    expect(alert).toMatchObject({ category: 'backup', severity: 'error', status: 'active' })
    expect(alert.title).toContain('weekly')
    expect(alert.message).toContain('snapshot refused')
  })

  it('an alerts cap that throws does not change what the schedule records', async () => {
    const h = await boot()
    h.emit.mockRejectedValue(new Error('alerts offline'))
    await vi.advanceTimersByTimeAsync(61_000)
    await vi.waitFor(async () => {
      const [schedule] = await h.listSchedules()
      expect(schedule?.lastError).toContain('snapshot refused')
    })
    expect(h.emit).toHaveBeenCalled()
  })
})
