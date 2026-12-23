/**
 * unraid-api 4.28 lacks `autoStartOrder`, `nominalPower` and `warningsAndAlerts`. The fixture is a
 * server that validates the REAL node-unraid query against a schema missing those fields, so a
 * section keeps reading (field absent = unknown) and its schema miss is logged once per connect.
 */
import type { IScopedLogger, LogExtras } from '@dominevo/types'
import { UnraidClient } from 'node-unraid'
import { beforeEach, describe, expect, it } from 'vitest'
import { settingsToConnection } from '../config.js'
import type { UnraidClientLike } from '../unraid-client-contract.js'
import { createLiveUnraidClient } from '../unraid-client-live.js'
import { UnraidIntegrationManager } from '../unraid-integration-manager.js'
import { unraidInstances } from '../unraid-node-resolver.js'
import {
  createSchemaDegradingFetch,
  stripFieldFromQuery,
  UnraidSchemaGaps,
} from '../unraid-schema-degrade.js'

const TYPE_OF: Readonly<Record<string, string>> = {
  autoStartOrder: 'DockerContainer',
  nominalPower: 'UPSPower',
  warningsAndAlerts: 'Notifications',
}

interface FakeServer {
  readonly fetch: typeof fetch
  readonly requests: string[]
}

/** A server whose schema lacks `missing`: validation fails (HTTP 400) when a query selects one. */
function serverLacking(missing: readonly string[], status = 400): FakeServer {
  const requests: string[] = []
  const fakeFetch: typeof fetch = async (_input, init) => {
    const raw = typeof init?.body === 'string' ? init.body : '{}'
    const body: { query?: string; operationName?: string } = JSON.parse(raw)
    const query = body.query ?? ''
    requests.push(query)
    const refused = missing.filter((f) => new RegExp(`\\b${f}\\b`).test(query))
    if (refused.length > 0) {
      const errors = refused.map((f) => ({
        message: `Cannot query field "${f}" on type "${TYPE_OF[f] ?? 'Query'}".`,
      }))
      return Response.json({ errors }, { status })
    }
    // A real server validates the whole document: a fragment nothing spreads is refused.
    const unused = [...query.matchAll(/fragment\s+(\w+)\s+on/g)]
      .map((m) => m[1])
      .filter((name) => name !== undefined && !new RegExp(`\\.\\.\\.\\s*${name}\\b`).test(query))
    if (unused.length > 0) {
      const errors = unused.map((name) => ({ message: `Fragment "${name}" is never used.` }))
      return Response.json({ errors }, { status })
    }
    const data = /UpsList/.test(query)
      ? {
          upsDevices: [
            {
              id: 'ups1',
              name: 'UPS',
              model: 'M',
              status: 'ONLINE',
              battery: { chargeLevel: 100, estimatedRuntime: 600, health: 'Good' },
              power: {
                inputVoltage: 230,
                outputVoltage: 230,
                loadPercentage: 12,
                currentPower: 40,
              },
            },
          ],
        }
      : /DockerList/.test(query)
        ? {
            docker: {
              id: 'd',
              containers: [
                {
                  id: 'c1',
                  names: ['/web'],
                  image: 'img',
                  state: 'RUNNING',
                  autoStart: true,
                  isUpdateAvailable: false,
                },
              ],
            },
          }
        : /NotificationsWarningsAndAlerts/.test(query)
          ? { notifications: { id: 'n' } }
          : { info: {} }
    return Response.json({ data })
  }
  return { fetch: fakeFetch, requests }
}

function liveOn(server: FakeServer, gaps = new UnraidSchemaGaps()): UnraidClientLike {
  const api = new UnraidClient({
    host: 'tower.example.com',
    apiKey: 'k',
    fetch: createSchemaDegradingFetch(server.fetch, gaps),
  })
  return createLiveUnraidClient(api, gaps)
}

describe('stripFieldFromQuery', () => {
  it('removes a leaf, a field with arguments and a field with a sub-selection', () => {
    expect(stripFieldFromQuery('{ a b(x: 1) c { d } e }', 'b')).toBe('{ a  c { d } e }')
    expect(stripFieldFromQuery('{ a b c { d } e }', 'c')).toBe('{ a b  e }')
    expect(stripFieldFromQuery('{ a nominalPower b }', 'nominalPower')).toBe('{ a  b }')
  })
  it('leaves a longer name that merely contains the field alone', () => {
    expect(stripFieldFromQuery('{ powerLevel power }', 'power')).toBe('{ powerLevel  }')
  })
  it('refuses a name that occurs more than once', () => {
    expect(stripFieldFromQuery('{ a { x } b { x } }', 'x')).toBeNull()
  })
  it('drops the fragment definition the removed field was the only user of', () => {
    const query = 'query Q { n { id w { ...F } y { ...G } } } fragment F on T { a b } fragment G on T { c }'
    expect(stripFieldFromQuery(query, 'w')).not.toMatch(/fragment F/)
    expect(stripFieldFromQuery(query, 'w')).toMatch(/fragment G/)
  })
  it('keeps a fragment another selection still spreads', () => {
    const query = 'query Q { n { id w { ...F } x { ...F } } } fragment F on T { a b }'
    expect(stripFieldFromQuery(query, 'w')).toMatch(/fragment F on T/)
  })
  it('refuses a removal that would leave an empty selection', () => {
    expect(stripFieldFromQuery('{ a { x } b }', 'x')).toBeNull()
  })
})

describe('a section whose schema lacks a field still reads, the field unknown', () => {
  it('dockers without autoStartOrder', async () => {
    const server = serverLacking(['autoStartOrder'])
    const containers = await liveOn(server).docker.list()
    expect(containers).toHaveLength(1)
    expect(containers[0]?.name).toBe('web')
    expect(containers[0]?.autostart).toBe(true)
  })

  it('UPS without nominalPower: nominal power is null, never 0', async () => {
    const server = serverLacking(['nominalPower'])
    const ups = await liveOn(server).ups?.list()
    expect(ups).toHaveLength(1)
    expect(ups?.[0]?.nominalPowerW).toBeNull()
    expect(ups?.[0]?.currentPowerW).toBe(40)
    expect(ups?.[0]?.loadPercent).toBe(12)
  })

  it('notifications without warningsAndAlerts: unknown (null), not zero, not a throw', async () => {
    const server = serverLacking(['warningsAndAlerts'])
    expect(await liveOn(server).notifications.active()).toBeNull()
  })

  it('a server answering the validation error with HTTP 200 degrades the same way', async () => {
    const server = serverLacking(['nominalPower'], 200)
    const ups = await liveOn(server).ups?.list()
    expect(ups?.[0]?.nominalPowerW).toBeNull()
    expect(ups?.[0]?.currentPowerW).toBe(40)
  })

  it('learns a gap once: the next poll sends the reduced query in one request', async () => {
    const server = serverLacking(['nominalPower'])
    const client = liveOn(server)
    await client.ups?.list()
    const afterFirst = server.requests.length
    await client.ups?.list()
    expect(server.requests.length - afterFirst).toBe(1)
    expect(client.schemaGaps?.()).toEqual([{ section: 'ups', fields: ['nominalPower'] }])
  })
})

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

describe('the integration manager says a schema miss once per connect', () => {
  beforeEach(() => {
    unraidInstances.setHostDevice('int_0072', 7201)
  })

  function managerOn(
    lines: LogLine[],
    missing: readonly string[],
    vmsList: () => Promise<[]> = async () => [],
  ): UnraidIntegrationManager {
    return new UnraidIntegrationManager({
      id: 'int_0072',
      name: 'Tower',
      connection: settingsToConnection({ host: 'tower.example.com', apiKey: 'k' }),
      logger: recordingLogger(lines),
      onConnected: () => undefined,
      onDisconnected: () => undefined,
      onPolled: () => undefined,
      makeClient: () => {
        const server = serverLacking(missing)
        const gaps = new UnraidSchemaGaps()
        const live = liveOn(server, gaps)
        return {
          ...live,
          connect: async () => undefined,
          // The array / CPU / VM reads are not under test.
          array: {
            ...live.array,
            get: async () => ({
              state: 'STARTED',
              capacityKb: { total: 1, used: 0, free: 1 },
              parityCheck: null,
              disks: [],
            }),
          },
          system: { cpu: async () => ({ percent: 1, tempC: null, powerW: null }) },
          vms: { ...live.vms, list: vmsList },
        }
      },
    })
  }

  const gapLines = (lines: LogLine[]): LogLine[] =>
    lines.filter((l) => l.level === 'warn' && l.extras?.meta?.['reason'] === 'schema-field-missing')

  it('warns once over many polls, naming section, fields and device', async () => {
    const lines: LogLine[] = []
    const manager = managerOn(lines, ['autoStartOrder', 'nominalPower', 'warningsAndAlerts'])
    await manager.start()
    for (let i = 0; i < 5; i += 1) await manager.poll()
    const warns = gapLines(lines)
    expect(warns.map((w) => w.extras?.meta?.['section']).sort()).toEqual([
      'dockers',
      'notifications',
      'ups',
    ])
    const ups = warns.find((w) => w.extras?.meta?.['section'] === 'ups')
    expect(ups?.extras?.meta?.['fields']).toEqual(['nominalPower'])
    expect(ups?.extras?.tags).toMatchObject({ deviceId: 7201 })
    const snapshot = manager.getSnapshot()
    expect(snapshot?.dockers).toHaveLength(1)
    expect(snapshot?.notifications).toBeNull()
    await manager.stop()
  })

  it('warns again after a reconnect', async () => {
    const lines: LogLine[] = []
    const manager = managerOn(lines, ['nominalPower'])
    await manager.start()
    await manager.poll()
    expect(gapLines(lines)).toHaveLength(1)
    await manager.stop()
    await manager.start()
    await manager.poll()
    expect(gapLines(lines)).toHaveLength(2)
    await manager.stop()
  })
})

describe('a section that keeps failing is one episode in the log', () => {
  beforeEach(() => {
    unraidInstances.setHostDevice('int_0072', 7201)
  })

  it('warns at the start, debugs the repeats, says info once when it recovers', async () => {
    const lines: LogLine[] = []
    let failure: string | null = 'connection reset'
    const manager = new UnraidIntegrationManager({
      id: 'int_0072',
      name: 'Tower',
      connection: settingsToConnection({ host: 'tower.example.com', apiKey: 'k' }),
      logger: recordingLogger(lines),
      onConnected: () => undefined,
      onDisconnected: () => undefined,
      onPolled: () => undefined,
      makeClient: () => {
        const live = liveOn(serverLacking([]))
        return {
          ...live,
          connect: async () => undefined,
          array: {
            ...live.array,
            get: async () => ({
              state: 'STARTED',
              capacityKb: { total: 1, used: 0, free: 1 },
              parityCheck: null,
              disks: [],
            }),
          },
          system: { cpu: async () => ({ percent: 1, tempC: null, powerW: null }) },
          vms: {
            ...live.vms,
            list: async () => {
              if (failure !== null) throw new Error(failure)
              return []
            },
          },
        }
      },
    })
    const vmLines = (level: string): LogLine[] =>
      lines.filter((l) => l.level === level && l.extras?.meta?.['section'] === 'vms')
    await manager.start()
    for (let i = 0; i < 4; i += 1) await manager.poll()
    expect(vmLines('warn')).toHaveLength(1)
    expect(vmLines('warn')[0]?.extras?.tags).toMatchObject({ deviceId: 7201 })
    expect(vmLines('debug').length).toBeGreaterThanOrEqual(3)
    failure = 'timeout'
    await manager.poll()
    expect(vmLines('warn')).toHaveLength(2)
    failure = null
    await manager.poll()
    await manager.poll()
    expect(vmLines('info')).toHaveLength(1)
    expect(vmLines('warn')).toHaveLength(2)
    await manager.stop()
  })
})
