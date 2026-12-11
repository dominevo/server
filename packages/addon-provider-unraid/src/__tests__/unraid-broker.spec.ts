/**
 * An Unraid server as an instance of the generic `broker` capability (`brokerKind: 'unraid'`,
 * planning#966): `getState` reads the poll snapshot, `publish` drives the admin actions through
 * the instance's own client, `subscribe` reports a change on the existing poll tick.
 */
import {
  type CapabilityDefinition,
  type InferNativeProvider,
  type IScopedLogger,
  type LogExtras,
  UNRAID_BROKER_ACTION_TOPICS,
  UnraidBrokerArrayStateSchema,
  UnraidBrokerContainersStateSchema,
  UnraidBrokerHostStateSchema,
  UnraidBrokerNotificationsStateSchema,
  UnraidBrokerUpsStateSchema,
  UnraidBrokerVmsStateSchema,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settingsToConnection, type UnraidConnectionConfig } from '../config.js'
import { registerUnraidStateRefresh } from '../devices/unraid-state-refresh.js'
import { UnraidBroker, UnraidBrokerError, type UnraidBrokerMessage } from '../unraid-broker.js'
import type {
  UnraidArrayInfo,
  UnraidClientLike,
  UnraidContainerInfo,
  UnraidVmInfo,
} from '../unraid-client-contract.js'
import { UNRAID_CONNECT_RETRY_DELAYS_MS, UnraidClientRegistry } from '../unraid-client-registry.js'
import { UnraidIntegrationManager } from '../unraid-integration-manager.js'
import { unraidInstances } from '../unraid-node-resolver.js'

const BROKER = 'int_0049'
const HOST_DEVICE = 6065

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

/** One recorded client call: the domain method and the id it was given. */
interface ClientCall {
  readonly method: string
  readonly id: string
}

/** The mutable server a fake client reads, so a spec can change what the next poll sees. */
interface FakeServer {
  containers: readonly UnraidContainerInfo[]
  vms: readonly UnraidVmInfo[]
  arrayState: 'STARTED' | 'STOPPED'
  /** The Docker service is off: the container list cannot be read. */
  dockerOff: boolean
  /** The server does not answer: a connect and a poll both fail. */
  down: boolean
  /** The server refuses every action. */
  actionsFail: boolean
  /** While set, a poll's read stays out until the gate resolves. */
  gate: Promise<void> | null
  /** How many snapshot reads reached the server. */
  polls: number
  /** The CPU sample of the next poll. */
  cpuPercent: number
  readonly calls: ClientCall[]
  /** Array start/stop and parity: must never be reached through the broker. */
  readonly destructive: string[]
}

function container(over: Partial<UnraidContainerInfo>): UnraidContainerInfo {
  return {
    id: 'c1',
    name: 'plex',
    state: 'running',
    image: 'example/plex:1',
    autostart: true,
    updateAvailable: false,
    cpuPercent: 3,
    memPercent: 4,
    ...over,
  }
}

function fakeServer(): FakeServer {
  return {
    containers: [container({}), container({ id: 'c2', name: 'sonarr', state: 'exited' })],
    vms: [{ id: 'v1', name: 'win11', state: 'running' }],
    arrayState: 'STARTED',
    dockerOff: false,
    down: false,
    actionsFail: false,
    gate: null,
    polls: 0,
    cpuPercent: 17,
    calls: [],
    destructive: [],
  }
}

function arrayOf(server: FakeServer): UnraidArrayInfo {
  return {
    state: server.arrayState,
    capacityKb: { total: 2000, used: 500, free: 1500 },
    parityCheck: { running: true, progress: 42 },
    disks: [
      {
        id: 'd1',
        name: 'disk1',
        fsSizeBytes: 100,
        fsUsedBytes: 40,
        fsFreeBytes: 60,
        tempC: 31,
        healthy: true,
      },
    ],
  }
}

function fakeClient(server: FakeServer): UnraidClientLike {
  const done = async (): Promise<void> => undefined
  const record =
    (method: string) =>
    async (id: string): Promise<void> => {
      if (server.actionsFail) throw new Error(`server refused ${method}`)
      server.calls.push({ method, id })
    }
  const destructive = (what: string) => async (): Promise<void> => {
    server.destructive.push(what)
  }
  return {
    connect: async () => {
      if (server.down) throw new Error('connect ECONNREFUSED')
    },
    disconnect: done,
    array: {
      get: async () => {
        server.polls += 1
        if (server.gate !== null) await server.gate
        if (server.down) throw new Error('read ETIMEDOUT')
        return arrayOf(server)
      },
      setState: destructive('array.setState'),
      parity: {
        start: destructive('parity.start'),
        cancel: destructive('parity.cancel'),
      },
    },
    docker: {
      list: async () => {
        if (server.dockerOff) throw new Error('docker service off')
        return server.containers
      },
      start: record('docker.start'),
      stop: record('docker.stop'),
      pause: record('docker.pause'),
      unpause: record('docker.unpause'),
    },
    vms: {
      list: async () => server.vms,
      start: record('vms.start'),
      stop: record('vms.stop'),
      pause: record('vms.pause'),
      resume: record('vms.resume'),
      forceStop: record('vms.forceStop'),
      reboot: record('vms.reboot'),
    },
    system: {
      cpu: async () => ({ percent: server.cpuPercent, tempC: 51, powerW: null }),
      info: async () => ({
        hostname: 'tower',
        machineUuid: 'uuid-1',
        macs: ['aa:bb'],
      }),
    },
    server: {
      info: async () => ({ flashGuid: 'flash-1', lanIp: '192.0.2.10' }),
    },
    notifications: {
      active: async () => ({
        activeCount: 2,
        latest: {
          id: 'n1',
          title: 'Disk warm',
          subject: 'disk1',
          description: 'disk1 is warm',
          importance: 'WARNING',
          timestamp: '2026-12-11T10:00:00.000Z',
        },
      }),
    },
    ups: {
      list: async () => [
        {
          id: 'ups1',
          name: 'APC',
          model: 'Back-UPS',
          status: 'ONLINE',
          chargeLevel: 97,
          estimatedRuntimeS: 1800,
          batteryHealth: 'Good',
          inputVoltage: 230,
          outputVoltage: 230,
          loadPercent: 21,
          nominalPowerW: 700,
          currentPowerW: 147,
        },
      ],
    },
  }
}

interface Rig {
  readonly broker: UnraidBroker
  readonly server: FakeServer
  readonly manager: UnraidIntegrationManager
  readonly messages: UnraidBrokerMessage[]
  readonly lines: LogLine[]
}

/** A connected instance wired the way the addon wires it: a poll fans the snapshot tick out. */
async function rig(): Promise<Rig> {
  const server = fakeServer()
  const lines: LogLine[] = []
  const messages: UnraidBrokerMessage[] = []
  const logger = recordingLogger(lines)
  const manager = new UnraidIntegrationManager({
    id: BROKER,
    name: 'Tower',
    connection: settingsToConnection({
      host: 'tower.example.com',
      apiKey: 'k-secret',
    }),
    logger,
    onConnected: () => undefined,
    onDisconnected: () => undefined,
    onPolled: (id) => {
      unraidInstances.emitSnapshot(id)
    },
    makeClient: () => fakeClient(server),
  })
  unraidInstances.set(BROKER, manager)
  unraidInstances.setHostDevice(BROKER, HOST_DEVICE)
  await manager.start()
  const broker = new UnraidBroker({
    logger,
    instances: unraidInstances,
    listBrokerIds: () => [BROKER],
    emit: (message) => {
      messages.push(message)
    },
  })
  return { broker, server, manager, messages, lines }
}

afterEach(() => {
  unraidInstances.clear()
})

/** The refusal reason a rejected call carries, or the unexpected outcome. */
async function refusalOf(call: Promise<unknown>): Promise<string> {
  try {
    await call
  } catch (err) {
    return err instanceof UnraidBrokerError ? err.reason : `not typed: ${String(err)}`
  }
  return 'resolved'
}

describe('unraid broker: getState', () => {
  it('host: the server and its CPU reading', async () => {
    const { broker } = await rig()
    const state = UnraidBrokerHostStateSchema.parse(
      await broker.toProvider().getState({ brokerId: BROKER, key: 'host' }),
    )
    expect(state).toMatchObject({
      name: 'Tower',
      status: 'connected',
      hostname: 'tower',
      lanIp: '192.0.2.10',
      cpu: { percent: 17, tempC: 51, powerW: null },
    })
  })

  it('array: state, capacity in bytes, parity and disks', async () => {
    const { broker } = await rig()
    const state = UnraidBrokerArrayStateSchema.parse(
      await broker.toProvider().getState({ brokerId: BROKER, key: 'array' }),
    )
    expect(state.state).toBe('STARTED')
    expect(state.capacityBytes).toEqual({
      total: 2000 * 1024,
      used: 500 * 1024,
      free: 1500 * 1024,
    })
    expect(state.parityCheck).toEqual({ running: true, progress: 42 })
    expect(state.disks.map((d) => d.name)).toEqual(['disk1'])
  })

  it('containers, vms, ups: the lists of the last poll', async () => {
    const { broker } = await rig()
    const provider = broker.toProvider()
    const containers = UnraidBrokerContainersStateSchema.parse(
      await provider.getState({ brokerId: BROKER, key: 'containers' }),
    )
    expect(containers.items?.map((c) => `${c.id}:${c.state}`)).toEqual(['c1:running', 'c2:exited'])
    const vms = UnraidBrokerVmsStateSchema.parse(
      await provider.getState({ brokerId: BROKER, key: 'vms' }),
    )
    expect(vms.items).toEqual([{ id: 'v1', name: 'win11', state: 'running' }])
    const ups = UnraidBrokerUpsStateSchema.parse(
      await provider.getState({ brokerId: BROKER, key: 'ups' }),
    )
    expect(ups.items?.[0]).toMatchObject({
      id: 'ups1',
      status: 'ONLINE',
      chargeLevel: 97,
    })
  })

  it('notifications: the active count and the latest one', async () => {
    const { broker } = await rig()
    const state = UnraidBrokerNotificationsStateSchema.parse(
      await broker.toProvider().getState({ brokerId: BROKER, key: 'notifications' }),
    )
    expect(state.activeCount).toBe(2)
    expect(state.latest?.title).toBe('Disk warm')
  })

  it('a list the poll could not read is unknown (null), never empty', async () => {
    const { broker, server, manager } = await rig()
    server.dockerOff = true
    await manager.poll()
    const state = UnraidBrokerContainersStateSchema.parse(
      await broker.toProvider().getState({ brokerId: BROKER, key: 'containers' }),
    )
    expect(state.items).toBeNull()
  })

  it('an unknown key or an unknown broker answers null and says why', async () => {
    const { broker, lines } = await rig()
    const provider = broker.toProvider()
    expect(await provider.getState({ brokerId: BROKER, key: 'shares' })).toBeNull()
    expect(await provider.getState({ brokerId: 'int_9999', key: 'host' })).toBeNull()
    const reasons = lines
      .filter((l) => l.message.includes('getState'))
      .map((l) => l.extras?.meta?.['reason'])
    expect(reasons).toEqual(['unknown-key', 'unknown-broker'])
  })

  it('never hands out the connection: getBrokerConfig is null and no state carries the key', async () => {
    const { broker } = await rig()
    const provider = broker.toProvider()
    expect(await provider.getBrokerConfig({ id: BROKER })).toBeNull()
    for (const key of ['host', 'array', 'containers', 'vms', 'ups', 'notifications']) {
      expect(JSON.stringify(await provider.getState({ brokerId: BROKER, key }))).not.toContain(
        'k-secret',
      )
    }
  })
})

describe('unraid broker: publish', () => {
  const EXPECTED: Readonly<Record<string, ClientCall>> = {
    'container.start': { method: 'docker.start', id: 'c1' },
    'container.stop': { method: 'docker.stop', id: 'c1' },
    'container.pause': { method: 'docker.pause', id: 'c1' },
    'container.unpause': { method: 'docker.unpause', id: 'c1' },
    'vm.start': { method: 'vms.start', id: 'v1' },
    'vm.stop': { method: 'vms.stop', id: 'v1' },
    'vm.pause': { method: 'vms.pause', id: 'v1' },
    'vm.resume': { method: 'vms.resume', id: 'v1' },
    'vm.forceStop': { method: 'vms.forceStop', id: 'v1' },
    'vm.reboot': { method: 'vms.reboot', id: 'v1' },
  }

  it('the expectation table covers every topic the broker accepts', () => {
    expect([...UNRAID_BROKER_ACTION_TOPICS].toSorted()).toEqual(Object.keys(EXPECTED).toSorted())
  })

  it.each(Object.entries(EXPECTED))('%s reaches the client', async (topic, call) => {
    const { broker, server, lines } = await rig()
    await broker.toProvider().publish({
      brokerId: BROKER,
      target: { topic },
      payload: { id: call.id },
    })
    expect(server.calls).toEqual([call])
    const sent = lines.find((l) => l.message.includes('action sent'))
    expect(sent?.extras?.tags).toMatchObject({ deviceId: HOST_DEVICE })
  })

  it('refuses a topic it does not serve, array start/stop and parity included', async () => {
    const { broker, server, lines } = await rig()
    const provider = broker.toProvider()
    for (const topic of ['container.remove', 'array.start', 'array.stop', 'parity.start']) {
      expect(
        await refusalOf(
          provider.publish({
            brokerId: BROKER,
            target: { topic },
            payload: {},
          }),
        ),
      ).toBe('unknown-topic')
    }
    expect(server.calls).toEqual([])
    expect(server.destructive).toEqual([])
    const refused = lines.filter((l) => l.level === 'warn' && l.message.includes('refused'))
    expect(refused.map((l) => l.extras?.meta?.['reason'])).toEqual([
      'unknown-topic',
      'unknown-topic',
      'unknown-topic',
      'unknown-topic',
    ])
  })

  it('refuses a bad target, a bad payload, an unlisted id and an unknown broker, by name', async () => {
    const { broker, server } = await rig()
    const provider = broker.toProvider()
    const topic = 'container.stop'
    expect(await refusalOf(provider.publish({ brokerId: BROKER, target: {}, payload: {} }))).toBe(
      'bad-target',
    )
    expect(
      await refusalOf(
        provider.publish({
          brokerId: BROKER,
          target: { topic },
          payload: { id: 7 },
        }),
      ),
    ).toBe('bad-payload')
    expect(await refusalOf(provider.publish({ brokerId: BROKER, target: { topic } }))).toBe(
      'bad-payload',
    )
    expect(
      await refusalOf(
        provider.publish({
          brokerId: BROKER,
          target: { topic },
          payload: { id: 'nope' },
        }),
      ),
    ).toBe('unknown-id')
    expect(
      await refusalOf(
        provider.publish({
          brokerId: 'int_9999',
          target: { topic },
          payload: { id: 'c1' },
        }),
      ),
    ).toBe('unknown-broker')
    expect(server.calls).toEqual([])
  })

  it('refuses while the server is not connected', async () => {
    const { broker, manager, server } = await rig()
    await manager.stop()
    expect(
      await refusalOf(
        broker.toProvider().publish({
          brokerId: BROKER,
          target: { topic: 'vm.start' },
          payload: { id: 'v1' },
        }),
      ),
    ).toBe('not-connected')
    expect(server.calls).toEqual([])
  })

  it('an error names the reason in its message', async () => {
    const { broker } = await rig()
    await expect(
      broker.toProvider().publish({ brokerId: BROKER, target: { topic: 'array.stop' } }),
    ).rejects.toThrow(/unknown-topic.*array\.stop/)
  })
})

describe('unraid broker: subscribe', () => {
  it('a container that changed state is one broker.message on the next poll', async () => {
    const { broker, server, manager, messages } = await rig()
    const provider = broker.toProvider()
    const { subscriptionId } = await provider.subscribe({
      brokerId: BROKER,
      filter: { topic: 'containers' },
    })
    await manager.poll()
    expect(messages).toEqual([])

    server.containers = [container({ state: 'exited' }), server.containers[1] ?? container({})]
    await manager.poll()
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({
      brokerId: BROKER,
      subscriptionId,
      key: 'containers',
    })
    const payload = UnraidBrokerContainersStateSchema.parse(messages[0]?.payload)
    expect(payload.items?.[0]?.state).toBe('exited')

    await manager.poll()
    expect(messages).toHaveLength(1)
  })

  it('a live CPU or memory sample alone is not a change', async () => {
    const { broker, server, manager, messages } = await rig()
    await broker.toProvider().subscribe({ brokerId: BROKER, filter: { topic: 'containers' } })
    server.containers = server.containers.map((c) => ({
      ...c,
      cpuPercent: 88,
      memPercent: 77,
    }))
    await manager.poll()
    expect(messages).toEqual([])
  })

  it('each topic reports only its own section', async () => {
    const { broker, server, manager, messages } = await rig()
    const provider = broker.toProvider()
    const vms = await provider.subscribe({
      brokerId: BROKER,
      filter: { topic: 'vms' },
    })
    const array = await provider.subscribe({
      brokerId: BROKER,
      filter: { topic: 'array' },
    })
    server.vms = [{ id: 'v1', name: 'win11', state: 'paused' }]
    await manager.poll()
    expect(messages.map((m) => m.subscriptionId)).toEqual([vms.subscriptionId])
    server.arrayState = 'STOPPED'
    await manager.poll()
    expect(messages.map((m) => m.subscriptionId)).toEqual([
      vms.subscriptionId,
      array.subscriptionId,
    ])
    expect(UnraidBrokerArrayStateSchema.parse(messages[1]?.payload).state).toBe('STOPPED')
  })

  it('the action a publish sent is reported without waiting for the next refresh', async () => {
    const { broker, server, messages } = await rig()
    const provider = broker.toProvider()
    await provider.subscribe({ brokerId: BROKER, filter: { topic: 'vms' } })
    server.vms = [{ id: 'v1', name: 'win11', state: 'shut off' }]
    await provider.publish({
      brokerId: BROKER,
      target: { topic: 'vm.stop' },
      payload: { id: 'v1' },
    })
    expect(messages).toHaveLength(1)
  })

  it('unsubscribe ends the stream', async () => {
    const { broker, server, manager, messages } = await rig()
    const provider = broker.toProvider()
    const { subscriptionId } = await provider.subscribe({
      brokerId: BROKER,
      filter: { topic: 'vms' },
    })
    await provider.unsubscribe({ brokerId: BROKER, subscriptionId })
    server.vms = []
    await manager.poll()
    expect(messages).toEqual([])
  })

  it('refuses a topic it cannot watch, a bad filter and an unknown broker, by name', async () => {
    const { broker } = await rig()
    const provider = broker.toProvider()
    expect(
      await refusalOf(provider.subscribe({ brokerId: BROKER, filter: { topic: 'ups' } })),
    ).toBe('unknown-topic')
    expect(await refusalOf(provider.subscribe({ brokerId: BROKER, filter: {} }))).toBe('bad-filter')
    expect(
      await refusalOf(provider.subscribe({ brokerId: 'int_9999', filter: { topic: 'vms' } })),
    ).toBe('unknown-broker')
  })
})

describe('unraid broker: getStatus', () => {
  it('counts the instances and the connected ones', async () => {
    const { broker, manager } = await rig()
    expect(await broker.toProvider().getStatus()).toEqual({
      brokerCount: 1,
      connectedCount: 1,
    })
    await manager.stop()
    expect(await broker.toProvider().getStatus()).toEqual({
      brokerCount: 1,
      connectedCount: 0,
    })
  })
})

/**
 * The cases below never call `manager.poll()`: every poll is one the production paths start
 * (a stale `getState`, a `publish`, the device refresh the core calls, a reconnect), through the
 * real client registry, wired the way the addon wires it.
 */
interface LiveRig {
  readonly broker: UnraidBroker
  readonly registry: UnraidClientRegistry
  readonly server: FakeServer
  readonly messages: UnraidBrokerMessage[]
  readonly lines: LogLine[]
}

const START = Date.parse('2026-12-11T10:00:00.000Z')
const POLL_INTERVAL_MS = 15_000

function liveConnection(host: string): UnraidConnectionConfig {
  return settingsToConnection({ host, apiKey: 'k-secret', pollIntervalMs: POLL_INTERVAL_MS })
}

/** A server with NO adopted device unless `adopted`: nothing refreshes it on a schedule. */
async function liveRig(options: { adopted?: boolean; down?: boolean } = {}): Promise<LiveRig> {
  const server = fakeServer()
  server.down = options.down ?? false
  const lines: LogLine[] = []
  const messages: UnraidBrokerMessage[] = []
  const logger = recordingLogger(lines)
  const registry = new UnraidClientRegistry(logger, {
    onConnected: () => undefined,
    onDisconnected: () => undefined,
    onPolled: (id) => {
      unraidInstances.emitSnapshot(id)
    },
    makeClient: () => fakeClient(server),
  })
  if (options.adopted === true) unraidInstances.setHostDevice(BROKER, HOST_DEVICE)
  await registry.upsert(BROKER, 'Tower', liveConnection('tower.example.com'), false)
  const broker = new UnraidBroker({
    logger,
    instances: unraidInstances,
    listBrokerIds: () => registry.list(),
    emit: (message) => {
      messages.push(message)
    },
  })
  return { broker, registry, server, messages, lines }
}

/** The part of the `device-state-refresh` provider the core's scheduler calls. */
interface RefreshProvider {
  readonly refresh: (input: { reason: string }) => Promise<unknown>
}

function isRefreshProvider(value: unknown): value is RefreshProvider {
  return (
    typeof value === 'object' &&
    value !== null &&
    'refresh' in value &&
    typeof value.refresh === 'function'
  )
}

const stopped = (server: FakeServer): readonly UnraidContainerInfo[] => [
  container({ state: 'exited' }),
  server.containers[1] ?? container({}),
]

describe('unraid broker: freshness with nothing pumping the polls', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(START)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a read inside the poll interval answers from the snapshot and polls nothing', async () => {
    const { broker, server } = await liveRig()
    expect(server.polls).toBe(1)
    vi.setSystemTime(START + POLL_INTERVAL_MS - 1)
    const state = UnraidBrokerContainersStateSchema.parse(
      await broker.toProvider().getState({ brokerId: BROKER, key: 'containers' }),
    )
    expect(state.polledAt).toBe(START)
    await vi.advanceTimersByTimeAsync(0)
    expect(server.polls).toBe(1)
  })

  it('a stale read is answered at once from the old snapshot, and revalidates for the next', async () => {
    const { broker, server } = await liveRig()
    const provider = broker.toProvider()
    server.containers = stopped(server)
    vi.setSystemTime(START + POLL_INTERVAL_MS)

    const stale = UnraidBrokerContainersStateSchema.parse(
      await provider.getState({ brokerId: BROKER, key: 'containers' }),
    )
    expect(stale.items?.[0]?.state).toBe('running')
    expect(stale.polledAt).toBe(START)

    await vi.advanceTimersByTimeAsync(0)
    expect(server.polls).toBe(2)
    const fresh = UnraidBrokerContainersStateSchema.parse(
      await provider.getState({ brokerId: BROKER, key: 'containers' }),
    )
    expect(fresh.items?.[0]?.state).toBe('exited')
    expect(fresh.polledAt).toBe(START + POLL_INTERVAL_MS)
    await vi.advanceTimersByTimeAsync(0)
    expect(server.polls).toBe(2)
  })

  it('stale reads that arrive together start ONE poll, and none of them waits for it', async () => {
    const { broker, server } = await liveRig()
    const provider = broker.toProvider()
    let open: () => void = () => undefined
    server.gate = new Promise<void>((resolve) => {
      open = resolve
    })
    vi.setSystemTime(START + POLL_INTERVAL_MS)

    const answers = await Promise.all([
      provider.getState({ brokerId: BROKER, key: 'containers' }),
      provider.getState({ brokerId: BROKER, key: 'vms' }),
      provider.getState({ brokerId: BROKER, key: 'array' }),
    ])
    expect(answers.every((answer) => answer !== null)).toBe(true)
    // A read that lands while the poll is still out, a full interval later, joins it.
    vi.setSystemTime(START + 2 * POLL_INTERVAL_MS)
    await provider.getState({ brokerId: BROKER, key: 'host' })
    expect(server.polls).toBe(2)

    open()
    server.gate = null
    await vi.advanceTimersByTimeAsync(0)
    expect(server.polls).toBe(2)
  })

  it('every payload says when it was polled', async () => {
    const { broker } = await liveRig()
    const provider = broker.toProvider()
    for (const key of ['host', 'array', 'containers', 'vms', 'ups', 'notifications']) {
      expect(await provider.getState({ brokerId: BROKER, key })).toMatchObject({ polledAt: START })
    }
  })

  it('a poll that fails says so: status error, counted as not connected, last snapshot kept', async () => {
    const { broker, server } = await liveRig()
    const provider = broker.toProvider()
    server.down = true
    vi.setSystemTime(START + POLL_INTERVAL_MS)
    await provider.getState({ brokerId: BROKER, key: 'host' })
    await vi.advanceTimersByTimeAsync(0)

    const host = UnraidBrokerHostStateSchema.parse(
      await provider.getState({ brokerId: BROKER, key: 'host' }),
    )
    expect(host.status).toBe('error')
    expect(host.error).toContain('ETIMEDOUT')
    expect(host.polledAt).toBe(START)
    expect(await provider.getStatus()).toEqual({ brokerCount: 1, connectedCount: 0 })
    const containers = UnraidBrokerContainersStateSchema.parse(
      await provider.getState({ brokerId: BROKER, key: 'containers' }),
    )
    expect(containers.items).toHaveLength(2)

    server.down = false
    vi.setSystemTime(START + 2 * POLL_INTERVAL_MS)
    await provider.getState({ brokerId: BROKER, key: 'host' })
    await vi.advanceTimersByTimeAsync(0)
    expect(await provider.getStatus()).toEqual({ brokerCount: 1, connectedCount: 1 })
  })
})

describe('unraid broker: subscriptions with nothing pumping the polls', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(START)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a server with no adopted device: the change is reported by the poll a stale read started', async () => {
    const { broker, server, messages } = await liveRig()
    const provider = broker.toProvider()
    await provider.subscribe({ brokerId: BROKER, filter: { topic: 'containers' } })
    server.containers = stopped(server)
    vi.setSystemTime(START + POLL_INTERVAL_MS)
    await provider.getState({ brokerId: BROKER, key: 'host' })
    await vi.advanceTimersByTimeAsync(0)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ brokerId: BROKER, key: 'containers' })
  })

  it('a server with an adopted device: the change is reported by the refresh the core calls', async () => {
    const { broker, server, messages } = await liveRig({ adopted: true })
    const refreshes: RefreshProvider[] = []
    registerUnraidStateRefresh({
      ctx: {
        registerNativeCap: <TCap extends CapabilityDefinition>(
          _capability: TCap,
          provider: InferNativeProvider<TCap>,
        ) => {
          if (isRefreshProvider(provider)) refreshes.push(provider)
        },
        unregisterNativeCap: () => undefined,
      },
      deviceId: HOST_DEVICE,
      integrationId: BROKER,
    })
    await broker.toProvider().subscribe({ brokerId: BROKER, filter: { topic: 'vms' } })
    server.vms = [{ id: 'v1', name: 'win11', state: 'paused' }]
    expect(refreshes).toHaveLength(1)
    await refreshes[0]?.refresh({ reason: 'schedule' })
    expect(messages).toHaveLength(1)
    expect(UnraidBrokerVmsStateSchema.parse(messages[0]?.payload).items?.[0]?.state).toBe('paused')
  })

  it('subscribed while the server is offline: the first snapshot is reported', async () => {
    const { broker, server, messages } = await liveRig({ down: true })
    const provider = broker.toProvider()
    expect(await provider.getState({ brokerId: BROKER, key: 'containers' })).toBeNull()
    await provider.subscribe({ brokerId: BROKER, filter: { topic: 'containers' } })
    await provider.subscribe({ brokerId: BROKER, filter: { topic: 'host' } })

    server.down = false
    await vi.advanceTimersByTimeAsync(UNRAID_CONNECT_RETRY_DELAYS_MS[0] ?? 0)
    expect(messages.map((m) => m.key).toSorted()).toEqual(['containers', 'host'])
    const host = messages.find((m) => m.key === 'host')
    expect(UnraidBrokerHostStateSchema.parse(host?.payload).status).toBe('connected')
  })

  it('host: going offline and coming back are reported, a CPU sample is not', async () => {
    const { broker, server, messages } = await liveRig()
    const provider = broker.toProvider()
    await provider.subscribe({ brokerId: BROKER, filter: { topic: 'host' } })
    const tick = async (n: number): Promise<void> => {
      vi.setSystemTime(START + n * POLL_INTERVAL_MS)
      await provider.getState({ brokerId: BROKER, key: 'host' })
      await vi.advanceTimersByTimeAsync(0)
    }
    server.cpuPercent = 93
    await tick(1)
    expect(messages).toEqual([])

    server.down = true
    await tick(2)
    await tick(3)
    server.down = false
    await tick(4)
    expect(messages.map((m) => UnraidBrokerHostStateSchema.parse(m.payload).status)).toEqual([
      'error',
      'connected',
    ])
  })

  it('a subscription outlives the manager a settings change replaced', async () => {
    const { broker, registry, server, messages } = await liveRig()
    const provider = broker.toProvider()
    await provider.subscribe({ brokerId: BROKER, filter: { topic: 'containers' } })
    const before = unraidInstances.getManager(BROKER)

    await registry.upsert(BROKER, 'Tower', liveConnection('tower-2.example.com'), false)
    expect(unraidInstances.getManager(BROKER)).not.toBe(before)
    // The new connection reads the same containers: nothing changed, nothing to report.
    expect(messages).toEqual([])

    server.containers = stopped(server)
    vi.setSystemTime(START + POLL_INTERVAL_MS)
    await provider.getState({ brokerId: BROKER, key: 'host' })
    await vi.advanceTimersByTimeAsync(0)
    expect(messages).toHaveLength(1)
  })

  it('a deleted integration: its subscriptions are dropped, and said so', async () => {
    const { broker, registry, server, messages, lines } = await liveRig()
    const provider = broker.toProvider()
    const { subscriptionId } = await provider.subscribe({
      brokerId: BROKER,
      filter: { topic: 'containers' },
    })
    await provider.subscribe({ brokerId: BROKER, filter: { topic: 'host' } })
    await registry.remove(BROKER)
    broker.forget(BROKER)
    const dropped = lines.find((l) => l.message.includes('subscriptions of a deleted server'))
    expect(dropped?.extras?.meta).toMatchObject({ brokerId: BROKER, dropped: 2 })

    // The same id comes back (a restored backup): the old subscriptions must not wake up.
    server.containers = stopped(server)
    await registry.upsert(BROKER, 'Tower', liveConnection('tower.example.com'), false)
    expect(messages).toEqual([])
    lines.length = 0
    await provider.unsubscribe({ brokerId: BROKER, subscriptionId })
    expect(lines.some((l) => l.message.includes('unknown subscription'))).toBe(true)
  })

  it('dispose: no subscription reports after the addon shut down', async () => {
    const { broker, server, messages } = await liveRig()
    const provider = broker.toProvider()
    await provider.subscribe({ brokerId: BROKER, filter: { topic: 'containers' } })
    broker.dispose()
    server.containers = stopped(server)
    vi.setSystemTime(START + POLL_INTERVAL_MS)
    await provider.getState({ brokerId: BROKER, key: 'host' })
    await vi.advanceTimersByTimeAsync(0)
    expect(server.polls).toBe(2)
    expect(messages).toEqual([])
  })
})

describe('unraid broker: publish with nothing pumping the polls', () => {
  it('an action the server refuses is a typed action-failed, logged with the device', async () => {
    const { broker, server, lines } = await liveRig({ adopted: true })
    server.actionsFail = true
    const call = broker.toProvider().publish({
      brokerId: BROKER,
      target: { topic: 'container.stop' },
      payload: { id: 'c1' },
    })
    await expect(call).rejects.toThrow(
      /action-failed.*container\.stop.*server refused docker\.stop/,
    )
    expect(await refusalOf(call)).toBe('action-failed')
    const warned = lines.find((l) => l.level === 'warn' && l.message.includes('publish refused'))
    expect(warned?.extras?.tags).toEqual({ deviceId: HOST_DEVICE })
    expect(warned?.extras?.meta).toMatchObject({ reason: 'action-failed', deviceIdKnown: true })
  })

  it('a server with no adopted device takes an action, and the line says no device id is known', async () => {
    const { broker, server, lines } = await liveRig()
    const result = await broker.toProvider().publish({
      brokerId: BROKER,
      target: { topic: 'vm.pause' },
      payload: { id: 'v1' },
    })
    expect(result).toEqual({ topic: 'vm.pause', id: 'v1' })
    expect(server.calls).toEqual([{ method: 'vms.pause', id: 'v1' }])
    const sent = lines.find((l) => l.message.includes('action sent'))
    expect(sent?.extras?.tags).toEqual({})
    expect(sent?.extras?.meta).toMatchObject({ deviceIdKnown: false })
  })

  it('an id the snapshot does not list yet is looked for once more before it is refused', async () => {
    const { broker, server } = await liveRig()
    const provider = broker.toProvider()
    // Created on the server after the last poll.
    server.containers = [...server.containers, container({ id: 'c3', name: 'radarr' })]
    const result = await provider.publish({
      brokerId: BROKER,
      target: { topic: 'container.stop' },
      payload: { id: 'c3' },
    })
    expect(result).toEqual({ topic: 'container.stop', id: 'c3' })
    expect(server.calls).toEqual([{ method: 'docker.stop', id: 'c3' }])

    const pollsBefore = server.polls
    expect(
      await refusalOf(
        provider.publish({
          brokerId: BROKER,
          target: { topic: 'container.stop' },
          payload: { id: 'gone' },
        }),
      ),
    ).toBe('unknown-id')
    expect(server.polls).toBe(pollsBefore + 1)
    expect(server.calls).toHaveLength(1)
  })
})
