/**
 * planning#873: a plain unexpose followed by an expose wiped device 615's HomeKit pairing
 * (AccessoryInfo, IdentifierCache, ControllerStorage) and every doorbell ring after it was
 * dropped. Unexposing keeps the pairing; only an explicit forget wipes it, and a wipe that
 * drops paired controllers says so, with its caller.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { HAPStorage } from '@homebridge/hap-nodejs'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import type { BridgeHost } from '../bridge-host.js'
import { BridgeInstance } from '../bridge-instance.js'
import { clearPairingFiles, deriveUsername, initHapStorage } from '../accessory-publisher.js'
import { ExportHapAddon } from '../hap-export.addon.js'
import { HAP_DEFAULT_INSTANCE_ID } from '../hap-instance-kinds.js'

interface LogLine {
  readonly level: string
  readonly message: string
  readonly meta: Record<string, unknown> | undefined
  readonly tags: Record<string, unknown>
}

const lines: LogLine[] = []

function loggerWith(tags: Record<string, unknown>) {
  const at =
    (level: string) =>
    (message: string, extra?: { meta?: Record<string, unknown> }): void => {
      lines.push({ level, message, meta: extra?.meta, tags })
    }
  return {
    info: at('info'),
    warn: at('warn'),
    debug: at('debug'),
    error: at('error'),
    withTags: (more: Record<string, unknown>) => loggerWith({ ...tags, ...more }),
  }
}

class TestAddon extends ExportHapAddon {
  override get ctx() {
    return { logger: loggerWith({}) } as unknown as ExportHapAddon['ctx']
  }
  add(inst: BridgeInstance): void {
    this.bridges.set(inst.id, inst)
  }
  provider() {
    return this.buildExportProvider()
  }
  protected override setExposedDevices(): Promise<void> {
    return Promise.resolve()
  }
  protected override async syncStateOf() {
    return new Map()
  }
}

function bridge(): BridgeInstance {
  const host = {
    accessory: null,
    dispose: async () => {},
    holds: () => false,
  } as unknown as BridgeHost
  return new BridgeInstance(
    HAP_DEFAULT_INSTANCE_ID,
    'Home',
    { username: 'AA:BB:CC:DD:EE:FF', uuid: 'bridge-uuid', pincode: '031-45-154' },
    host,
    { name: 'HomeKit exposure', devices: [], actions: [] },
  )
}

function storageKeys(uuid: string): readonly string[] {
  const mac = deriveUsername(uuid).replace(/:/g, '').toUpperCase()
  return [
    `AccessoryInfo.${mac}.json`,
    `IdentifierCache.${mac}.json`,
    `ControllerStorage.${mac}.json`,
  ]
}

function seedPairing(uuid: string): void {
  const storage = HAPStorage.storage()
  const [info, ...rest] = storageKeys(uuid)
  storage.setItemSync(info ?? '', { pairedClients: { 'ios-1': {}, 'ios-2': {} } })
  for (const key of rest) storage.setItemSync(key, { seeded: true })
}

function stored(uuid: string): readonly boolean[] {
  const storage = HAPStorage.storage()
  return storageKeys(uuid).map((key) => storage.getItemSync(key) !== undefined)
}

beforeAll(async () => {
  await initHapStorage(mkdtempSync(path.join(tmpdir(), 'hap-pairing-')))
})
beforeEach(() => {
  lines.length = 0
})

describe('unexposing a device keeps its pairing', () => {
  it('a plain cap unexpose leaves AccessoryInfo, IdentifierCache and ControllerStorage', async () => {
    const addon = new TestAddon()
    const inst = bridge()
    addon.add(inst)
    const uuid = inst.accessoryUuidOf('camera', 615)
    seedPairing(uuid)
    expect(stored(uuid)).toEqual([true, true, true])

    await addon.provider().unexposeDevice({ instanceId: HAP_DEFAULT_INSTANCE_ID, deviceId: '615' })

    expect(stored(uuid)).toEqual([true, true, true])
    const line = lines.find((l) => l.message === 'export-hap: unexposed device')
    expect(line?.tags['deviceId']).toBe(615)
    expect(line?.meta).toMatchObject({ caller: 'cap unexposeDevice', pairing: 'kept' })
  })

  it('an explicit forgetPairing wipes it, naming the caller and the paired count', async () => {
    const addon = new TestAddon()
    const inst = bridge()
    addon.add(inst)
    const uuid = inst.accessoryUuidOf('camera', 616)
    seedPairing(uuid)

    await addon
      .provider()
      .unexposeDevice({ instanceId: HAP_DEFAULT_INSTANCE_ID, deviceId: '616', forgetPairing: true })

    expect(stored(uuid)).toEqual([false, false, false])
    const warn = lines.find((l) => l.level === 'warn')
    expect(warn?.tags['deviceId']).toBe(616)
    expect(warn?.meta).toMatchObject({
      pairedClients: 2,
      reason: 'unexpose device 616 by cap unexposeDevice',
    })
  })
})

describe('clearPairingFiles', () => {
  it('stays quiet when the wiped accessory held no paired controller', () => {
    const logger = loggerWith({})
    const returned = clearPairingFiles(
      'never-paired-uuid',
      logger as unknown as IScopedLogger,
      'test',
    )
    expect(returned).toBe(0)
    expect(lines.filter((l) => l.level === 'warn')).toEqual([])
  })

  it('warns with the count when it removes a non-empty pairedClients set', () => {
    seedPairing('paired-uuid')
    const returned = clearPairingFiles(
      'paired-uuid',
      loggerWith({}) as unknown as IScopedLogger,
      'bridge removed',
    )
    expect(returned).toBe(2)
    expect(lines.filter((l) => l.level === 'warn')).toHaveLength(1)
  })
})
