/**
 * A host on an older (or newer) unraid-api schema must still connect: a section the API refuses
 * degrades to unknown, and a connect that failed is retried under a bound instead of waiting for
 * a runner respawn. The exact 4.28 failure (`warningsAndAlerts` missing) is the fixture.
 */
import type { IScopedLogger, LogExtras } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settingsToConnection } from '../config.js'
import type { UnraidClientLike } from '../unraid-client-contract.js'
import { UnraidClientError } from '../unraid-client-live.js'
import { UNRAID_CONNECT_RETRY_DELAYS_MS, UnraidClientRegistry } from '../unraid-client-registry.js'
import { UnraidIntegrationManager } from '../unraid-integration-manager.js'
import { buildEntityDescriptors } from '../unraid-mapping.js'
import { unraidInstances } from '../unraid-node-resolver.js'

/** The Host device the provider registered for integration `int_0049` (ids are not numeric). */
const HOST_DEVICE = 6065

beforeEach(() => {
  unraidInstances.setHostDevice('int_0049', HOST_DEVICE)
})

afterEach(() => {
  unraidInstances.setHostDevice('int_0049', null)
  unraidInstances.setHostDevice('int_0050', null)
})

const SCHEMA_ERROR = 'Cannot query field "warningsAndAlerts" on type "Notifications".'
const DAY_MS = 24 * 3600_000

interface LogLine {
  readonly level: string
  readonly message: string
  readonly extras: LogExtras | undefined
}

function recordingLogger(lines: LogLine[]): IScopedLogger {
  const at =
    (level: string) =>
    (message: string, extras?: LogExtras): void => {
      lines.push({ level, message, extras })
    }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

interface ClientOverrides {
  readonly connect?: () => Promise<void>
  readonly notifications?: UnraidClientLike['notifications']['active']
}

function fakeClient(over: ClientOverrides): UnraidClientLike {
  const done = async (): Promise<void> => undefined
  return {
    connect: over.connect ?? done,
    disconnect: done,
    array: {
      get: async () => ({
        state: 'STARTED',
        capacityKb: { total: 1, used: 0, free: 1 },
        parityCheck: null,
        disks: [],
      }),
      setState: done,
      parity: { start: done, cancel: done },
    },
    docker: {
      list: async () => [],
      start: done,
      stop: done,
      pause: done,
      unpause: done,
    },
    vms: {
      list: async () => [],
      start: done,
      stop: done,
      pause: done,
      resume: done,
      forceStop: done,
      reboot: done,
    },
    system: { cpu: async () => ({ percent: 1, tempC: null, powerW: null }) },
    notifications: {
      active: over.notifications ?? (async () => ({ activeCount: 0, latest: null })),
    },
  }
}

const connection = settingsToConnection({
  host: 'tower.example.com',
  apiKey: 'k',
})

function managerWith(lines: LogLine[], over: ClientOverrides): UnraidIntegrationManager {
  return new UnraidIntegrationManager({
    id: 'int_0049',
    name: 'Tower',
    connection,
    logger: recordingLogger(lines),
    onConnected: () => undefined,
    onDisconnected: () => undefined,
    onPolled: () => undefined,
    makeClient: () => fakeClient(over),
  })
}

describe('snapshot: the notifications section', () => {
  it('a schema error on notifications degrades that section and still connects', async () => {
    const lines: LogLine[] = []
    const manager = managerWith(lines, {
      notifications: async () => {
        throw new UnraidClientError('api', SCHEMA_ERROR)
      },
    })
    await manager.start()
    expect(manager.status).toBe('connected')
    expect(manager.getSnapshot()?.notifications).toBeNull()
    expect(manager.getSnapshot()?.array.state).toBe('STARTED')
    const warn = lines.find(
      (l) => l.level === 'warn' && l.extras?.meta?.['section'] === 'notifications',
    )
    expect(warn?.extras?.tags).toMatchObject({ deviceId: 6065 })
    expect(warn?.extras?.meta?.['reason']).toBe('schema-field-missing')
    await manager.stop()
  })

  it('an unknown notification count is a null reading, never zero', async () => {
    const manager = managerWith([], {
      notifications: async () => {
        throw new Error(SCHEMA_ERROR)
      },
    })
    await manager.start()
    const snapshot = manager.getSnapshot()
    if (snapshot === null) throw new Error('snapshot expected')
    const entry = buildEntityDescriptors(snapshot).find((d) => d.key === 'active_notifications')
    expect(entry?.numeric?.value).toBeNull()
    await manager.stop()
  })
})

describe('registry: a failed connect is retried under a bound', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function registryFailing(
    lines: LogLine[],
    connect: () => Promise<void>,
    connected: string[],
  ): UnraidClientRegistry {
    return new UnraidClientRegistry(recordingLogger(lines), {
      makeClient: () => fakeClient({ connect }),
      onConnected: (id) => void connected.push(id),
      onDisconnected: () => undefined,
      onPolled: () => undefined,
    })
  }

  it('reconnects after the first attempt failed, without a respawn', async () => {
    vi.useFakeTimers()
    const lines: LogLine[] = []
    const connected: string[] = []
    let attempts = 0
    const registry = registryFailing(
      lines,
      async () => {
        attempts++
        if (attempts === 1) throw new UnraidClientError('transport', 'ECONNREFUSED')
      },
      connected,
    )
    await registry.upsert('int_0049', 'Tower', connection, false)
    expect(connected).toEqual([])
    await vi.advanceTimersByTimeAsync(UNRAID_CONNECT_RETRY_DELAYS_MS[0] ?? 0)
    expect(attempts).toBe(2)
    expect(connected).toEqual(['int_0049'])
    const failed = lines.find((l) => l.message.includes('connect failed'))
    expect(failed?.extras?.meta?.['reason']).toBe('transport')
    expect(failed?.extras?.tags).toMatchObject({ deviceId: 6065 })
    await registry.shutdown()
  })

  it('stops after the bounded number of attempts and says so', async () => {
    vi.useFakeTimers()
    const lines: LogLine[] = []
    let attempts = 0
    const registry = registryFailing(lines, async () => {
      attempts++
      throw new UnraidClientError('transport', 'down')
    }, [])
    await registry.upsert('int_0049', 'Tower', connection, false)
    await vi.advanceTimersByTimeAsync(DAY_MS)
    expect(attempts).toBe(1 + UNRAID_CONNECT_RETRY_DELAYS_MS.length)
    expect(lines.some((l) => l.message.includes('giving up'))).toBe(true)
    await registry.shutdown()
  })

  it('does not retry a rejected API key', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const registry = registryFailing([], async () => {
      attempts++
      throw new UnraidClientError('auth', 'bad key')
    }, [])
    await registry.upsert('int_0049', 'Tower', connection, false)
    await vi.advanceTimersByTimeAsync(DAY_MS)
    expect(attempts).toBe(1)
    await registry.shutdown()
  })

  it('remove() cancels a pending retry', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const registry = registryFailing([], async () => {
      attempts++
      throw new UnraidClientError('transport', 'down')
    }, [])
    await registry.upsert('int_0050', 'Tower', connection, false)
    await registry.remove('int_0050')
    await vi.advanceTimersByTimeAsync(DAY_MS)
    expect(attempts).toBe(1)
  })
})

describe('log lines carry the integration device id, never the integration id', () => {
  const noop = (): undefined => undefined
  const registryWith = (lines: LogLine[]): UnraidClientRegistry =>
    new UnraidClientRegistry(recordingLogger(lines), {
      makeClient: () =>
        fakeClient({
          connect: async () => {
            throw new UnraidClientError('auth', 'bad key')
          },
        }),
      onConnected: noop,
      onDisconnected: noop,
      onPolled: noop,
    })

  it('tags connect-failed, rejected-key and locked-key lines with the Host device id', async () => {
    const lines: LogLine[] = []
    const registry = registryWith(lines)
    await registry.upsert('int_0049', 'Tower', connection, false)
    unraidInstances.setHostDevice('int_0050', 7001)
    await registry.upsert('int_0050', 'Locked', connection, true)
    const tagged = lines.filter((l) => l.extras?.meta?.['integrationId'] === 'int_0049')
    expect(tagged.length).toBeGreaterThanOrEqual(2)
    for (const l of tagged) {
      expect(l.extras?.tags).toMatchObject({ deviceId: HOST_DEVICE })
      expect(l.extras?.meta?.['deviceIdKnown']).toBe(true)
    }
    const locked = lines.find((l) => l.message.includes('stored but unreadable'))
    expect(locked?.extras?.tags).toMatchObject({ deviceId: 7001 })
    await registry.shutdown()
  })

  it('before the Host device registered, the line says so and carries no invented id', async () => {
    unraidInstances.setHostDevice('int_0049', null)
    const lines: LogLine[] = []
    const registry = registryWith(lines)
    await registry.upsert('int_0049', 'Tower', connection, false)
    const failed = lines.find((l) => l.message.includes('connect failed'))
    expect(failed?.extras?.tags?.deviceId).toBeUndefined()
    expect(failed?.extras?.meta?.['deviceIdKnown']).toBe(false)
    await registry.shutdown()
  })
})
