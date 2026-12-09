/**
 * An addon's manifest declares data folders with a backup policy; the
 * orchestrator reads them from the kernel on every run. A `never` folder is
 * not archived, an `optional` one only when the trigger names it, and a name
 * no installed addon offers is refused before anything is queued.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  type AddonContext,
  type AddonDataFolderDeclarer,
  type IScopedLogger,
  type StorageLocation,
  settingsStoreCapability,
} from '@dominevo/types'
import * as tar from 'tar'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CapabilityRegistry } from '../../../kernel/capability-registry.js'
import {
  makeAddonContext,
  registrationsOf,
} from '../../device-manager/__tests__/typed-addon-context.js'
import { SqliteSettingsBackend } from '../../sqlite-storage/sqlite-settings-backend.js'
import { BackupOrchestratorAddon } from '../backup-orchestrator.addon.js'

interface OptionalFolder {
  readonly id: string
  readonly label: string
  readonly fileCount: number
}
interface Provider {
  trigger(input?: {
    destinations?: string[]
    locations?: string[]
    dataFolders?: string[]
  }): Promise<unknown>
  listLocations(): Promise<
    readonly { name: string; fileCount: number; optionalFolders?: readonly OptionalFolder[] }[]
  >
}

function isProvider(value: unknown): value is Provider {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'listLocations') === 'function' &&
    typeof Reflect.get(value, 'trigger') === 'function'
  )
}

function quietLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const SETTINGS = {
  readAddonStore: async () => ({}),
  writeAddonStore: async () => undefined,
} as unknown as NonNullable<AddonContext['settings']>

const DEST: StorageLocation = {
  id: 'backups:smb',
  type: 'backups',
  displayName: 'NAS share',
  providerId: 'smb-storage',
  config: {},
  enabled: true,
  isSystem: false,
  createdAt: 1,
  updatedAt: 1,
}

const DECLARED: AddonDataFolderDeclarer[] = [
  {
    addonId: 'media-library',
    folders: [
      { path: 'trickplay', policy: 'never', label: 'Trickplay' },
      { path: 'thumb-cache', policy: 'optional', label: 'Thumbnail cache' },
    ],
  },
]

describe('addon data folders in a backup run', () => {
  let dataDir = ''
  let addon: BackupOrchestratorAddon
  let provider: Provider
  let uploaded: Buffer[]

  beforeEach(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-folders-run-'))
    for (const rel of [
      'config.yaml',
      'addons-data/media-library/state.json',
      'addons-data/media-library/trickplay/a.jpg',
      'addons-data/media-library/thumb-cache/b.jpg',
    ]) {
      fs.mkdirSync(path.dirname(path.join(dataDir, rel)), { recursive: true })
      fs.writeFileSync(path.join(dataDir, rel), 'content')
    }
    const settings = new SqliteSettingsBackend(':memory:')
    await settings.initialize()
    const registry = new CapabilityRegistry(quietLogger())
    registry.declareCapability(settingsStoreCapability)
    registry.registerProvider('settings-store', 'storage-orchestrator', settings)

    uploaded = []
    const parts = new Map<string, Uint8Array[]>()
    let n = 0
    const api = {
      storage: {
        listLocations: { query: async () => [DEST] },
        beginUpload: {
          mutate: async () => {
            const uploadId = `up-${++n}`
            parts.set(uploadId, [])
            return { uploadId }
          },
        },
        writeChunk: {
          mutate: async (input: { uploadId: string; data: Uint8Array }) => {
            parts.get(input.uploadId)?.push(Buffer.from(input.data))
          },
        },
        finalizeUpload: {
          mutate: async (input: { uploadId: string }) => {
            uploaded.push(Buffer.concat(parts.get(input.uploadId) ?? []))
          },
        },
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
        logger: quietLogger(),
        settings: SETTINGS,
        api,
        kernel: {
          localNodeId: 'hub',
          capabilityRegistry: registry,
          listBackupDataFolders: () => DECLARED,
        },
      }),
      dataDir,
      nodeDataDir: dataDir,
    }
    const found = registrationsOf(await addon.initialize(ctx)).find((r) => isProvider(r.provider))
    if (found === undefined || !isProvider(found.provider)) throw new Error('no backup provider')
    provider = found.provider
  })

  afterEach(async () => {
    await addon.shutdown()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  /** Paths of the newest uploaded archive that are archived data (not the manifest). */
  const lastArchivePaths = async (): Promise<string[]> => {
    const file = path.join(dataDir, 'uploaded.tar.gz')
    fs.writeFileSync(file, uploaded[uploaded.length - 1] ?? Buffer.alloc(0))
    const out: string[] = []
    await tar.list({
      file,
      onReadEntry: (e) => {
        out.push(e.path.replace(/^\.\//, ''))
      },
    })
    return out
  }

  it('a never folder is not archived; an optional one only when the trigger names it', async () => {
    await provider.trigger({ destinations: [DEST.id], locations: ['addons-data'] })
    let paths = await lastArchivePaths()
    expect(paths).toContain('addons-data/media-library/state.json')
    expect(paths.some((p) => p.includes('trickplay') || p.includes('thumb-cache'))).toBe(false)

    await provider.trigger({
      destinations: [DEST.id],
      locations: ['addons-data'],
      dataFolders: ['addons-data/media-library/thumb-cache'],
    })
    paths = await lastArchivePaths()
    expect(paths).toContain('addons-data/media-library/thumb-cache/b.jpg')
    expect(paths.some((p) => p.includes('trickplay'))).toBe(false)
  })

  it('refuses a folder no addon offers, before anything is queued', async () => {
    await expect(
      provider.trigger({
        destinations: [DEST.id],
        locations: ['addons-data'],
        dataFolders: ['addons-data/media-library/trickplay'],
      }),
    ).rejects.toThrow(/not an optional folder/)
    expect(uploaded).toHaveLength(0)
  })

  it('listLocations offers the optional folder as an extra and leaves it out of the location size', async () => {
    const addonsData = (await provider.listLocations()).find((l) => l.name === 'addons-data')
    expect(addonsData?.fileCount).toBe(1)
    expect(addonsData?.optionalFolders).toEqual([
      expect.objectContaining({
        id: 'addons-data/media-library/thumb-cache',
        label: 'Thumbnail cache',
        fileCount: 1,
      }),
    ])
  })
})
