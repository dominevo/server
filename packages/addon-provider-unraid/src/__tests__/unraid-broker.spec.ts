/**
 * An Unraid server as an instance of the generic `broker` capability (`brokerKind: 'unraid'`,
 * planning#966): `getState` reads the poll snapshot, `publish` drives the admin actions through
 * the instance's own client, `subscribe` reports a change on the existing poll tick.
 */
import type { IScopedLogger, LogExtras } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { settingsToConnection } from '../config.js'
import {
  UNRAID_BROKER_ACTION_TOPICS,
  UnraidBroker,
  UnraidBrokerError,
  type UnraidBrokerMessage,
} from '../unraid-broker.js'
import {
  UnraidBrokerArrayStateSchema,
  UnraidBrokerContainersStateSchema,
  UnraidBrokerHostStateSchema,
  UnraidBrokerNotificationsStateSchema,
  UnraidBrokerUpsStateSchema,
  UnraidBrokerVmsStateSchema,
} from '../unraid-broker-state.js'
import type {
  UnraidClientLike,
  UnraidContainerInfo,
  UnraidVmInfo,
} from '../unraid-client-contract.js'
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
    calls: [],
    destructive: [],
  }
}

function fakeClient(server: FakeServer): UnraidClientLike {
  const done = async (): Promise<void> => undefined
  const record =
    (method: string) =>
    async (id: string): Promise<void> => {
      server.calls.push({ method, id })
    }
  const destructive = (what: string) => async (): Promise<void> => {
    server.destructive.push(what)
  }
  return {
    connect: done,
    disconnect: done,
    array: {
      get: async () => ({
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
      }),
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
      cpu: async () => ({ percent: 17, tempC: 51, powerW: null }),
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
