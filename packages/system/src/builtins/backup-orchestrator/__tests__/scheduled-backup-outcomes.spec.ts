/**
 * What a SCHEDULED run does to the operator's alert and to the schedule's own
 * record, through the real addon: failure, partial landing, a clean run after
 * a restart, a cancelled run, a skipped run, and an alerts cap that throws.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  type Alert,
  type AddonContext,
  type DataStoreDatabase,
  type IScopedLogger,
  type StorageLocation,
  settingsStoreCapability,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CapabilityRegistry } from '../../../kernel/capability-registry.js'
import {
  makeAddonContext,
  registrationsOf,
} from '../../device-manager/__tests__/typed-addon-context.js'
import { SqliteSettingsBackend } from '../../sqlite-storage/sqlite-settings-backend.js'
import { BackupOrchestratorAddon } from '../backup-orchestrator.addon.js'
import { scheduledBackupAlertId } from '../scheduled-backup-alerts.js'
import { makeBackupRecords } from './support/backup-records.js'

interface ScheduleWire {
  readonly id: string
  readonly lastSuccessAt?: number
  readonly lastError?: string
}

interface Provider {
  listSchedules(): Promise<readonly ScheduleWire[]>
  listRuns(): Promise<readonly { id: string; state: string }[]>
  cancel(input: { runId: string }): Promise<{ cancelled: boolean }>
  upsertSchedule(input: {
    label: string
    cron: string
    enabled: boolean
    locationIds: readonly string[]
    retentionCount: number
    dataSources?: readonly string[]
    databases?: readonly DataStoreDatabase[]
  }): Promise<ScheduleWire>
}

function isProvider(value: unknown): value is Provider {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'upsertSchedule') === 'function' &&
    typeof Reflect.get(value, 'cancel') === 'function'
  )
}

interface Logged {
  readonly level: string
  readonly message: string
}

const RAW_SECRET_ERROR = 'smb://nas.example.test/private-share refused for account backup-admin'

function dest(id: string, displayName: string): StorageLocation {
  return {
    id,
    type: 'backups',
    displayName,
    providerId: 'filesystem-storage',
    config: {},
    enabled: true,
    isSystem: false,
    createdAt: 1,
    updatedAt: 1,
  }
}

const GOOD = dest('backups:good', 'Local disk')
const BAD = dest('backups:bad', 'NAS share')

interface Options {
  readonly destinations: readonly StorageLocation[]
  /** Destinations whose upload is refused. */
  readonly refuse?: readonly string[]
  /** An alert already open before the run (a previous night, before a restart). */
  readonly openAlertId?: string
  readonly alertsThrow?: boolean
  /** Cancel the run from inside its first upload. */
  readonly cancelDuringUpload?: boolean
  /** Ask for a database the owner does not have: the tick skips the run. */
  readonly nothingToCarry?: boolean
}

describe('a due scheduled backup, through the real addon', () => {
  let dataDir = ''
  let addon: BackupOrchestratorAddon | null = null
  let provider: Provider
  const logs: Logged[] = []
  const alerts = new Map<string, { id: string; status: string }>()
  const emitted: Alert[] = []
  const updates: { alertId: string; status: unknown }[] = []

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-sched-outcome-'))
    fs.writeFileSync(path.join(dataDir, 'config.yaml'), 'cluster: test\n')
    logs.length = 0
    alerts.clear()
    emitted.length = 0
    updates.length = 0
  })

  afterEach(async () => {
    await addon?.shutdown()
    addon = null
    vi.useRealTimers()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  async function boot(options: Options): Promise<void> {
    const logger: IScopedLogger = {
      debug: () => undefined,
      info: (message) => void logs.push({ level: 'info', message }),
      warn: (message) => void logs.push({ level: 'warn', message }),
      error: (message) => void logs.push({ level: 'error', message }),
      child: () => logger,
      withTags: () => logger,
    }
    const settings = new SqliteSettingsBackend(':memory:')
    await settings.initialize()
    const registry = new CapabilityRegistry(logger)
    registry.declareCapability(settingsStoreCapability)
    registry.registerProvider('settings-store', 'storage-orchestrator', settings)
    if (options.openAlertId !== undefined) {
      alerts.set(options.openAlertId, { id: options.openAlertId, status: 'active' })
    }
    const uploads = new Map<string, string>()
    let n = 0
    const api = {
      alerts: {
        emit: {
          mutate: async (alert: Alert) => {
            emitted.push(alert)
            if (options.alertsThrow) throw new Error('alerts offline')
            alerts.set(alert.id, { id: alert.id, status: alert.status })
          },
        },
        // The alerts cap answers newest first and stops at 100 unless asked for more.
        list: {
          query: async (filter: { limit?: number }) =>
            [...alerts.values()].reverse().slice(0, filter.limit ?? 100),
        },
        update: {
          mutate: async (input: { alertId: string; patch: { status?: string } }) => {
            updates.push({ alertId: input.alertId, status: input.patch.status })
            if (options.alertsThrow) throw new Error('alerts offline')
            alerts.set(input.alertId, { id: input.alertId, status: input.patch.status ?? '' })
          },
        },
      },
      databaseSnapshot: { listDatabases: { query: async () => ({ databases: [] }) } },
      storage: {
        listLocations: { query: async () => [...options.destinations] },
        beginUpload: {
          mutate: async (input: { location: string }) => {
            if (options.refuse?.includes(input.location)) throw new Error(RAW_SECRET_ERROR)
            if (options.cancelDuringUpload) {
              const run = (await provider.listRuns()).find((r) => r.state === 'running')
              if (run) await provider.cancel({ runId: run.id })
            }
            const uploadId = `up-${++n}`
            uploads.set(uploadId, input.location)
            return { uploadId }
          },
        },
        writeChunk: { mutate: async () => undefined },
        finalizeUpload: { mutate: async () => undefined },
        abortUpload: { mutate: async () => undefined },
        delete: { mutate: async () => undefined },
        exists: { query: async () => false },
        read: { query: async () => new Uint8Array() },
        write: { mutate: async () => undefined },
      },
    }
    addon = new BackupOrchestratorAddon()
    const ctx: AddonContext = {
      ...makeAddonContext({
        id: 'backup-orchestrator',
        logger,
        settings: {
          readAddonStore: async () => ({}),
          writeAddonStore: async () => undefined,
        } as unknown as NonNullable<AddonContext['settings']>,
        api,
        records: (await makeBackupRecords()).records,
        kernel: { localNodeId: 'hub', capabilityRegistry: registry },
      }),
      dataDir,
      nodeDataDir: dataDir,
    }
    const found = registrationsOf(await addon.initialize(ctx)).find((r) => isProvider(r.provider))
    if (found === undefined || !isProvider(found.provider)) throw new Error('no backup provider')
    provider = found.provider
    await provider.upsertSchedule({
      label: 'nightly',
      cron: '* * * * *',
      enabled: true,
      locationIds: options.destinations.map((d) => d.id),
      retentionCount: 3,
      dataSources: ['config.yaml'],
      ...(options.nothingToCarry ? { databases: ['events' as const] } : {}),
    })
  }

  const fire = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(61_000)
  }

  const schedule = async (): Promise<ScheduleWire | undefined> =>
    (await provider.listSchedules())[0]

  it('a partial landing raises the partial alert with display names, stamps success, writes no lastError', async () => {
    await boot({ destinations: [GOOD, BAD], refuse: [BAD.id] })
    await fire()
    await vi.waitFor(() => expect(emitted).toHaveLength(1))
    const [alert] = emitted
    expect(alert?.severity).toBe('warning')
    expect(alert?.message).toContain('NAS share')
    expect(alert?.message).not.toContain(BAD.id)
    expect(JSON.stringify(alert)).not.toContain('private-share')
    await vi.waitFor(async () => expect((await schedule())?.lastSuccessAt).toBeDefined())
    expect((await schedule())?.lastError).toBeUndefined()
  })

  it('a clean run closes an alert left open before a restart, whatever lastError says', async () => {
    await boot({ destinations: [GOOD], openAlertId: scheduledBackupAlertId('x') })
    // The id of the real schedule is only known now: open its alert, as a previous night left it.
    const id = (await schedule())?.id ?? ''
    alerts.set(scheduledBackupAlertId(id), { id: scheduledBackupAlertId(id), status: 'active' })
    await fire()
    await vi.waitFor(() =>
      expect(updates).toEqual([{ alertId: scheduledBackupAlertId(id), status: 'completed' }]),
    )
    expect(emitted).toEqual([])
  })

  it('a clean run closes its alert even behind more than a page of newer ones', async () => {
    await boot({ destinations: [GOOD] })
    const id = scheduledBackupAlertId((await schedule())?.id ?? '')
    alerts.set(id, { id, status: 'active' })
    for (let i = 0; i < 150; i++) alerts.set(`newer-${i}`, { id: `newer-${i}`, status: 'active' })
    await fire()
    await vi.waitFor(() => expect(updates).toEqual([{ alertId: id, status: 'completed' }]))
  })

  it('a clean run with nothing open touches no alert', async () => {
    await boot({ destinations: [GOOD] })
    await fire()
    await vi.waitFor(async () => expect((await schedule())?.lastSuccessAt).toBeDefined())
    expect(emitted).toEqual([])
    expect(updates).toEqual([])
  })

  it('a failed run alerts with a plain reason, never the raw error, which stays in the log only', async () => {
    await boot({ destinations: [BAD], refuse: [BAD.id] })
    await fire()
    await vi.waitFor(() => expect(emitted).toHaveLength(1))
    expect(emitted[0]?.severity).toBe('error')
    expect(JSON.stringify(emitted[0])).not.toContain('private-share')
    expect(JSON.stringify(emitted[0])).not.toContain('backup-admin')
    await vi.waitFor(async () => expect((await schedule())?.lastError).toBeDefined())
    expect(logs.some((l) => l.level === 'error' && l.message === 'Scheduled backup failed')).toBe(
      true,
    )
  })

  it('a cancelled run is logged as cancelled: no success stamp, nothing raised or closed', async () => {
    await boot({
      destinations: [GOOD],
      cancelDuringUpload: true,
      openAlertId: 'placeholder',
    })
    const id = (await schedule())?.id ?? ''
    alerts.set(scheduledBackupAlertId(id), { id: scheduledBackupAlertId(id), status: 'active' })
    await fire()
    await vi.waitFor(() =>
      expect(logs.some((l) => l.message === 'Scheduled backup cancelled')).toBe(true),
    )
    expect(logs.some((l) => l.message === 'Scheduled backup completed')).toBe(false)
    expect(emitted).toEqual([])
    expect(updates).toEqual([])
    expect((await schedule())?.lastSuccessAt).toBeUndefined()
  })

  it('a skipped run (nothing to carry) neither raises nor closes: it backed nothing up, so it claims no success', async () => {
    await boot({ destinations: [GOOD], nothingToCarry: true })
    const id = (await schedule())?.id ?? ''
    alerts.set(scheduledBackupAlertId(id), { id: scheduledBackupAlertId(id), status: 'active' })
    await fire()
    await vi.waitFor(() =>
      expect(logs.some((l) => l.message.startsWith('Scheduled backup skipped'))).toBe(true),
    )
    expect(emitted).toEqual([])
    expect(updates).toEqual([])
    expect(alerts.get(scheduledBackupAlertId(id))?.status).toBe('active')
  })

  it('an alerts cap that throws changes nothing the schedule records', async () => {
    await boot({ destinations: [BAD], refuse: [BAD.id], alertsThrow: true })
    await fire()
    await vi.waitFor(async () => expect((await schedule())?.lastError).toBeDefined())
    expect(emitted.length).toBeGreaterThan(0)
    expect(logs.some((l) => l.message === 'scheduled backup: the alert could not be updated')).toBe(
      true,
    )
  })
})
