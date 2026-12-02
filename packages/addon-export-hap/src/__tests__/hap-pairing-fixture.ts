/**
 * Shared fixture of the pairing specs: a recording logger, a typed stub helper, a bridge, and the
 * three hap-nodejs storage blobs a pairing leaves behind.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { HAPStorage } from '@homebridge/hap-nodejs'
import type { IScopedLogger, LogTags } from '@dominevo/types'
import { deriveUsername, initHapStorage } from '../accessory-publisher.js'
import type { BridgeHost } from '../bridge-host.js'
import { BridgeInstance } from '../bridge-instance.js'
import type { HapBridgeExportsBody } from '../hap-export-records.js'

/**
 * A partial test double typed as the thing it stands for. The one assertion lives here, a
 * documented type boundary: a spec supplies only the members the code under test reads, and the
 * full surface of a context or a host is not worth faking.
 */
export function stubOf<T extends object>(partial: Partial<T>): T {
  return partial as T
}

export interface LogLine {
  readonly level: string
  readonly message: string
  readonly meta: Readonly<Record<string, unknown>> | undefined
  readonly tags: LogTags
}

/** A real `IScopedLogger` that records what it was asked to log. */
export class RecordingLogger implements IScopedLogger {
  constructor(
    readonly lines: LogLine[] = [],
    private readonly tags: LogTags = {},
  ) {}

  private record(level: string, message: string, extras?: { meta?: Record<string, unknown> }) {
    this.lines.push({ level, message, meta: extras?.meta, tags: this.tags })
  }

  debug(message: string, extras?: { meta?: Record<string, unknown> }): void {
    this.record('debug', message, extras)
  }
  info(message: string, extras?: { meta?: Record<string, unknown> }): void {
    this.record('info', message, extras)
  }
  warn(message: string, extras?: { meta?: Record<string, unknown> }): void {
    this.record('warn', message, extras)
  }
  error(message: string, extras?: { meta?: Record<string, unknown> }): void {
    this.record('error', message, extras)
  }
  child(): IScopedLogger {
    return new RecordingLogger(this.lines, this.tags)
  }
  withTags(more: LogTags): IScopedLogger {
    return new RecordingLogger(this.lines, { ...this.tags, ...more })
  }
}

export async function useTempHapStorage(): Promise<void> {
  await initHapStorage(mkdtempSync(path.join(tmpdir(), 'hap-pairing-')))
}

export function bridgeOf(
  id: string,
  exposure: HapBridgeExportsBody = { name: 'HomeKit exposure', devices: [], actions: [] },
): BridgeInstance {
  const host = stubOf<BridgeHost>({ accessory: null, dispose: async () => {}, holds: () => false })
  return new BridgeInstance(
    id,
    id,
    { username: 'AA:BB:CC:DD:EE:FF', uuid: `uuid-${id}`, pincode: '031-45-154' },
    host,
    exposure,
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

/** A paired accessory: two controllers in AccessoryInfo, plus the two sibling blobs. */
export function seedPairing(uuid: string): void {
  const storage = HAPStorage.storage()
  const [info, ...rest] = storageKeys(uuid)
  storage.setItemSync(info ?? '', { pairedClients: { 'ios-1': {}, 'ios-2': {} } })
  for (const key of rest) storage.setItemSync(key, { seeded: true })
}

/** Which of the three blobs are still stored. */
export function stored(uuid: string): readonly boolean[] {
  const storage = HAPStorage.storage()
  return storageKeys(uuid).map((key) => storage.getItemSync(key) !== undefined)
}
