import { describe, expect, it, vi } from 'vitest'
import {
  buildMeshPageHandlers,
  MeshJoinUnsupportedError,
  MeshNetworkNotFoundError,
  meshPageActions,
  MeshScanTracker,
} from '../src/capabilities/mesh-page-actions.js'
import type { MeshPageJoinRequest } from '../src/capabilities/mesh-page-actions.js'
import type { MeshRefreshResult } from '../src/capabilities/device-mesh.cap.js'

const COUNTS: MeshRefreshResult = { readNodes: 4, failedNodes: 0, skippedNodes: 1 }

interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(reason: Error): void
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined
  let reject: (reason: Error) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('MeshScanTracker', () => {
  it('returns running at once and settles when the scan does', async () => {
    const tracker = new MeshScanTracker(() => 100)
    const work = deferred<MeshRefreshResult>()
    const started = tracker.start('n1', () => work.promise)
    expect(started).toMatchObject({ running: true, startedAt: 100, result: null })
    work.resolve(COUNTS)
    await vi.waitFor(() => {
      expect(tracker.state('n1')).toMatchObject({ running: false, result: COUNTS, error: null })
    })
  })

  it('joins a scan already running instead of starting a second', async () => {
    const tracker = new MeshScanTracker()
    const run = vi.fn(() => new Promise<MeshRefreshResult>(() => undefined))
    tracker.start('n1', run)
    tracker.start('n1', run)
    await Promise.resolve()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('records a failure and keeps the previous result', async () => {
    const tracker = new MeshScanTracker()
    tracker.start('n1', async () => COUNTS)
    await vi.waitFor(() => expect(tracker.state('n1').result).toEqual(COUNTS))
    tracker.start('n1', async () => {
      throw new Error('coordinator offline')
    })
    await vi.waitFor(() => expect(tracker.state('n1').running).toBe(false))
    expect(tracker.state('n1')).toMatchObject({ result: COUNTS, error: 'coordinator offline' })
  })

  it('records a synchronous throw instead of throwing into the caller', async () => {
    const tracker = new MeshScanTracker()
    expect(() =>
      tracker.start('n1', () => {
        throw new Error('boom')
      }),
    ).not.toThrow()
    await vi.waitFor(() => expect(tracker.state('n1').error).toBe('boom'))
  })

  it('keeps one network from touching another', async () => {
    const tracker = new MeshScanTracker()
    tracker.start('n1', () => new Promise<MeshRefreshResult>(() => undefined))
    expect(tracker.state('n2').running).toBe(false)
  })

  it('reports each settled scan to onSettled', async () => {
    const onSettled = vi.fn()
    const tracker = new MeshScanTracker(Date.now, onSettled)
    tracker.start('n1', async () => COUNTS)
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1))
    expect(onSettled.mock.calls[0]?.[0]).toBe('n1')
  })

  it('declares queries for reads and mutations for writes', () => {
    expect(meshPageActions.meshSnapshot.kind).toBe('query')
    expect(meshPageActions.meshScanStart.kind).toBe('mutation')
    expect(meshPageActions.meshRemoveNode.kind).toBe('mutation')
  })
})

describe('buildMeshPageHandlers', () => {
  const topology = { network: null, readAt: null, nodes: [], links: [] }
  const closed = { open: false, closesAt: null, via: null, supportsRouterJoin: false }
  const features = {
    supportsJoin: false,
    supportsRouterJoin: false,
    credentialKinds: [],
    supportsRemove: true,
    supportsForceRemove: false,
    supportsBlock: false,
    maxJoinDurationS: null,
  }

  function fixture(scan: () => Promise<MeshRefreshResult>, supportsJoin = false) {
    const openJoin = vi.fn(async (_request: MeshPageJoinRequest) => closed)
    const remove = vi.fn(async () => ({ removed: true }))
    const handlers = buildMeshPageHandlers(
      {
        networks: async () => [{ id: 'n1', name: 'Home', connected: true }],
        network: (id) =>
          id !== 'n1'
            ? null
            : {
                topology: () => topology,
                features: () => ({ ...features, supportsJoin }),
                joinState: () => closed,
                diagnostics: () => {
                  throw new Error('not listed')
                },
                scan,
                openJoin,
                remove,
              },
      },
      new MeshScanTracker(),
      () => 777,
    )
    return { handlers, remove, openJoin }
  }

  it('meshScanStart answers while the scan is pending, and the snapshot polls it to done', async () => {
    const work = deferred<MeshRefreshResult>()
    const { handlers } = fixture(() => work.promise)
    const started = await handlers.meshScanStart({ networkId: 'n1' })
    expect(started.scan.running).toBe(true)
    expect((await handlers.meshSnapshot({ networkId: 'n1' })).scan.running).toBe(true)
    work.resolve(COUNTS)
    await vi.waitFor(async () => {
      expect((await handlers.meshSnapshot({ networkId: 'n1' })).scan).toMatchObject({
        running: false,
        result: COUNTS,
      })
    })
  })

  it('the snapshot carries the server clock for the join countdown', async () => {
    const { handlers } = fixture(async () => COUNTS)
    expect((await handlers.meshSnapshot({ networkId: 'n1' })).serverNow).toBe(777)
  })

  it('an unknown network is a typed refusal', async () => {
    const { handlers } = fixture(async () => COUNTS)
    await expect(handlers.meshSnapshot({ networkId: 'zz' })).rejects.toBeInstanceOf(
      MeshNetworkNotFoundError,
    )
  })

  it('a network with no join window refuses to open one', async () => {
    const { handlers } = fixture(async () => COUNTS)
    await expect(handlers.meshOpenJoin({ networkId: 'n1', durationS: 60 })).rejects.toBeInstanceOf(
      MeshJoinUnsupportedError,
    )
  })

  it('open join hands the router and the credential to the network, and not the network id', async () => {
    const { handlers, openJoin } = fixture(async () => COUNTS, true)
    await handlers.meshOpenJoin({
      networkId: 'n1',
      durationS: 60,
      viaDeviceId: 4,
      credential: { kind: 'install-code', value: 'abc' },
    })
    expect(openJoin).toHaveBeenCalledWith({
      durationS: 60,
      viaDeviceId: 4,
      credential: { kind: 'install-code', value: 'abc' },
    })
  })

  it('remove passes force and block as explicit booleans', async () => {
    const { handlers, remove } = fixture(async () => COUNTS)
    await handlers.meshRemoveNode({ networkId: 'n1', nodeKey: 'a', force: true })
    expect(remove).toHaveBeenCalledWith('a', true, false)
  })
})
