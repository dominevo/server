/**
 * The poll of one Unraid integration: which read is allowed to start, and whose answer is kept.
 * Every case drives the real manager against the fake server; a gate holds a read out so the
 * spec can act while it is in flight.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { settingsToConnection } from '../config.js'
import { UnraidIntegrationManager } from '../unraid-integration-manager.js'
import { unraidInstances } from '../unraid-node-resolver.js'
import { type FakeServer, fakeClient, fakeServer, recordingLogger } from './unraid-fake-server.js'

const ID = 'int_0049'

interface Gate {
  readonly open: () => void
}

interface ManagerRig {
  readonly manager: UnraidIntegrationManager
  readonly server: FakeServer
  /** The ids `onPolled` was called with, in order. */
  readonly polled: string[]
}

/** Hold every read that starts from now on until `open()`. */
function gate(server: FakeServer): Gate {
  let release: () => void = () => undefined
  server.gate = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    open: () => {
      server.gate = null
      release()
    },
  }
}

function managerRig(): ManagerRig {
  const server = fakeServer()
  const polled: string[] = []
  const manager = new UnraidIntegrationManager({
    id: ID,
    name: 'Tower',
    connection: settingsToConnection({ host: 'tower.example.com', apiKey: 'k-secret' }),
    logger: recordingLogger([]),
    onConnected: () => undefined,
    onDisconnected: () => undefined,
    onPolled: (id) => {
      polled.push(id)
    },
    makeClient: () => fakeClient(server),
  })
  return { manager, server, polled }
}

afterEach(() => {
  unraidInstances.clear()
})

describe('unraid integration manager: a poll that lands late', () => {
  it('a read that answers after the server was stopped is discarded', async () => {
    const { manager, server, polled } = managerRig()
    await manager.start()
    const held = gate(server)
    const poll = manager.poll()
    await manager.stop()
    held.open()
    await poll

    expect(server.polls).toBe(2)
    expect(manager.getSnapshot()).toBeNull()
    expect(manager.polledAt).toBeNull()
    expect(manager.status).toBe('disconnected')
    expect(polled).toEqual([ID])
  })

  it('a read that fails after the server was stopped does not turn it to error', async () => {
    const { manager, server, polled } = managerRig()
    await manager.start()
    const held = gate(server)
    const poll = manager.poll()
    await manager.stop()
    server.down = true
    held.open()
    await poll

    expect(manager.status).toBe('disconnected')
    expect(manager.error).toBeNull()
    expect(polled).toEqual([ID])
  })
})

describe('unraid integration manager: which poll may start', () => {
  it('a poll asked while the first read of a connect is out starts no second read', async () => {
    const { manager, server } = managerRig()
    const held = gate(server)
    const starting = manager.start()
    await Promise.resolve()
    await Promise.resolve()
    expect(manager.status).toBe('connecting')
    expect(server.polls).toBe(1)

    await manager.poll()
    expect(server.polls).toBe(1)

    held.open()
    await starting
    expect(manager.status).toBe('connected')
    expect(server.polls).toBe(1)
  })

  it('a poll on a stopped server reads nothing', async () => {
    const { manager, server } = managerRig()
    await manager.start()
    await manager.stop()
    await manager.poll()
    expect(server.polls).toBe(1)
    expect(manager.status).toBe('disconnected')
  })
})

describe('unraid integration manager: pollFresh', () => {
  it('reads the server after the write, not from the poll that was already out', async () => {
    const { manager, server } = managerRig()
    server.actionsApply = true
    await manager.start()
    const held = gate(server)
    // In flight: it listed the containers before the action below.
    const stale = manager.poll()
    await manager.client?.docker.stop('c1')
    const fresh = manager.pollFresh()
    held.open()
    await Promise.all([stale, fresh])

    expect(server.polls).toBe(3)
    expect(manager.getSnapshot()?.dockers?.find((c) => c.id === 'c1')?.state).toBe('exited')
  })
})
