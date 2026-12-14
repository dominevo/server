import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import {
  MatterCommissioningError,
  MatterJsController,
  type MatterFabricServer,
} from '../matter-controller-impl.js'
import {
  CommissionPhase,
  FABRIC_LEFT_ON_DEVICE_HINT,
  type CommissionProgress,
} from '../matter-commission-progress.js'

interface LoggedLine {
  readonly level: string
  readonly message: string
  readonly tags: Record<string, unknown> | undefined
}

function recordingLogger(lines: LoggedLine[]): IScopedLogger {
  const push =
    (level: string) =>
    (message: string, extras?: { tags?: Record<string, unknown> }): void => {
      lines.push({ level, message, tags: extras?.tags })
    }
  const logger: IScopedLogger = {
    debug: push('debug'),
    info: push('info'),
    warn: push('warn'),
    error: push('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

function behaviorClass(clusterId: number): unknown {
  return class {
    static readonly cluster = { id: clusterId }
  }
}

interface FakePeerHandle {
  readonly peer: Record<string, unknown>
  readonly deleted: () => number
  readonly decommissioned: () => number
  readonly subscribed: () => number
  /** The interview lands: BasicInformation and the lock endpoint appear. */
  readonly interview: () => void
}

/** A commissioned peer; `peerAddress` absent models matter.js's discovery-time client node. */
function fakePeer(options: {
  readonly nodeId?: string
  readonly interviewed: boolean
  readonly online?: boolean
  /** The decommission round trip fails with this error; `none` has no method at all. */
  readonly decommission?: Error | 'none'
}): FakePeerHandle {
  let interviewed = options.interviewed
  let deleted = 0
  let decommissioned = 0
  let subscribed = 0
  const lock: unknown = {
    number: 1,
    behaviors: { supported: { doorLock: behaviorClass(0x0101) } },
    parts: [],
    stateOf: (id: string): unknown =>
      id === 'descriptor' ? { deviceTypeList: [{ deviceType: 10, revision: 1 }] } : {},
    commandsOf: (): unknown => ({}),
  }
  const peer: Record<string, unknown> = {
    id: options.nodeId === undefined ? 'peer3' : `peer-${options.nodeId}`,
    ...(options.nodeId !== undefined ? { peerAddress: { nodeId: BigInt(options.nodeId) } } : {}),
    number: 0,
    lifecycle: {
      isOnline: options.online ?? true,
      online: { on: () => undefined, off: () => undefined },
      offline: { on: () => undefined, off: () => undefined },
    },
    behaviors: { supported: {} },
    get parts(): unknown[] {
      return interviewed ? [lock] : []
    },
    stateOf: (id: string): unknown => {
      if (id === 'basicInformation') {
        return interviewed ? { vendorName: 'Acme', productName: 'Lock' } : {}
      }
      return {}
    },
    commandsOf: (): unknown => ({}),
    interaction: {
      subscribe: async () => {
        subscribed += 1
        return { close: async () => undefined }
      },
    },
    delete: async () => {
      deleted += 1
    },
  }
  if (options.decommission === 'none') {
    // No decommission method on the peer at all.
  } else {
    const failure = options.decommission
    peer['decommission'] = async () => {
      decommissioned += 1
      if (failure !== undefined) throw failure
    }
  }
  return {
    peer,
    deleted: () => deleted,
    decommissioned: () => decommissioned,
    subscribed: () => subscribed,
    interview: () => {
      interviewed = true
    },
  }
}

function controllerFor(
  peers: unknown[],
  commission: MatterFabricServer['commission'],
  extras: {
    readonly phases?: CommissionProgress[]
    readonly lines?: LoggedLine[]
    readonly interviewTimeoutMs?: number
    readonly order?: string[]
  } = {},
): MatterJsController {
  return new MatterJsController(
    {
      brokerId: 'matter_001',
      dataDir: '/tmp/matter-test',
      interviewTimeoutMs: extras.interviewTimeoutMs ?? 5_000,
      interviewPollMs: 100,
      ...(extras.phases !== undefined
        ? {
            onCommissionProgress: (p: CommissionProgress) => extras.phases?.push(p),
          }
        : {}),
      openServer: async () => ({
        start: async () => undefined,
        close: async () => undefined,
        listPeers: () => peers,
        useRandomNodeIds: async () => {
          extras.order?.push('random-ids')
        },
        commission: async (input) => {
          extras.order?.push('commission')
          return commission(input)
        },
      }),
    },
    recordingLogger(extras.lines ?? []),
  )
}

describe('ghost peers (a client node created at discovery, never commissioned)', () => {
  it('listNodes and syncSubscriptions skip a peer without a peer address', async () => {
    const ghost = fakePeer({ interviewed: false })
    const real = fakePeer({ nodeId: '7', interviewed: true })
    const controller = controllerFor([ghost.peer, real.peer], async () => real.peer)
    await controller.start()
    const nodes = await controller.listNodes()
    expect(nodes.map((n) => n.nodeId)).toEqual(['7'])
    expect(ghost.subscribed()).toBe(0)
    expect(real.subscribed()).toBe(1)
    await controller.stop()
  })

  it('a failed commissioning deletes every ghost and keeps the real peers', async () => {
    const ghost = fakePeer({ interviewed: false })
    const ghostTwo = fakePeer({ interviewed: false })
    const real = fakePeer({ nodeId: '7', interviewed: true })
    const lines: LoggedLine[] = []
    const controller = controllerFor(
      [ghost.peer, real.peer, ghostTwo.peer],
      async () => {
        throw new Error('Node ID 1 is already commissioned and can not be reused')
      },
      { lines },
    )
    await controller.start()
    await expect(controller.commissionNode('34970112332')).rejects.toThrow()
    expect([ghost.deleted(), ghostTwo.deleted(), real.deleted()]).toEqual([1, 1, 0])
    expect(lines.some((l) => l.message.includes('ghost'))).toBe(true)
    await controller.stop()
  })
})

describe('node id allocation (planning#1232)', () => {
  it('switches to random node ids before every commissioning, never after', async () => {
    const order: string[] = []
    const peers = [
      fakePeer({ nodeId: '1', interviewed: true }).peer,
      fakePeer({ nodeId: '2', interviewed: true }).peer,
    ]
    const controller = controllerFor(
      peers,
      async () => {
        const joined = fakePeer({ nodeId: '3', interviewed: true }).peer
        peers.push(joined)
        return joined
      },
      { order },
    )
    await controller.start()
    await controller.commissionNode('34970112332')
    expect(order).toEqual(['random-ids', 'commission'])
    await controller.stop()
  })
})

describe('commission failures carry the reason', () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ['Node ID 1 is already commissioned and can not be reused', 'node-id-conflict', 'node id'],
    ['Device is already commissioned to another fabric', 'already-commissioned', 'already'],
    ['Commissioned fabrics (5) exceed supported fabrics (5)', 'fabric-full', 'fabrics'],
    ['Incorrect key confirmation', 'wrong-code', 'key confirmation'],
  ]
  for (const [raw, code, phrase] of cases) {
    it(`names "${raw}"`, async () => {
      const phases: CommissionProgress[] = []
      const lines: LoggedLine[] = []
      const controller = controllerFor(
        [],
        async () => {
          throw new Error('Operation aborted', { cause: new Error(raw) })
        },
        { phases, lines },
      )
      await controller.start()
      await expect(controller.commissionNode('34970112332')).rejects.toThrow(
        new RegExp(`matter-commission:${code}:.*${phrase}`, 'i'),
      )
      expect(phases.at(-1)?.failure).toBe(code)
      expect(phases.at(-1)?.message).toMatch(new RegExp(phrase, 'i'))
      const warn = lines.find((l) => l.message === 'MatterJsController: commissioning failed')
      expect(warn).toBeDefined()
      await controller.stop()
    })
  }
})

describe('commissioning waits for the interview', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('resolves only after the node exposes its name and endpoints, through the real steps', async () => {
    vi.useFakeTimers()
    const node = fakePeer({ nodeId: '7', interviewed: false })
    const phases: CommissionProgress[] = []
    const controller = controllerFor(
      [node.peer],
      async ({ onPase, onStep }) => {
        onPase()
        onStep(CommissionPhase.Attestation)
        onStep(CommissionPhase.Network)
        onStep(CommissionPhase.Case)
        return node.peer
      },
      { phases },
    )
    await controller.start()
    let settled = false
    const result = controller.commissionNode('34970112332').then((r) => {
      settled = true
      return r
    })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(settled).toBe(false)
    expect(phases.at(-1)?.phase).toBe(CommissionPhase.Interview)
    node.interview()
    await vi.advanceTimersByTimeAsync(200)
    expect(await result).toEqual({ nodeId: '7' })
    const snapshot = await controller.getNode('7')
    expect(snapshot?.label).toBe('Acme Lock')
    expect(snapshot?.endpoints.some((e) => e.endpointId === 1)).toBe(true)
    expect(phases.map((p) => p.phase)).toEqual([
      CommissionPhase.Discovering,
      CommissionPhase.Pase,
      CommissionPhase.Attestation,
      CommissionPhase.Network,
      CommissionPhase.Case,
      CommissionPhase.Interview,
    ])
    await controller.stop()
  })

  it('an interview that never lands fails, names why and does not leave the node behind', async () => {
    vi.useFakeTimers()
    const node = fakePeer({ nodeId: '7', interviewed: false })
    const phases: CommissionProgress[] = []
    const controller = controllerFor([node.peer], async () => node.peer, {
      phases,
      interviewTimeoutMs: 2_000,
    })
    await controller.start()
    const outcome = controller.commissionNode('34970112332').then(
      () => 'resolved',
      (err: unknown) => (err instanceof Error ? err.message : 'other'),
    )
    await vi.advanceTimersByTimeAsync(2_500)
    expect(await outcome).toMatch(/interview/)
    expect(node.decommissioned()).toBe(1)
    expect(phases.at(-1)?.phase).toBe(CommissionPhase.Failed)
    await controller.stop()
  })
})

describe('node presence at boot', () => {
  it('is unknown (null) until the first contact attempt ended', async () => {
    const hanging = fakePeer({ nodeId: '7', interviewed: true, online: false })
    const interaction = hanging.peer['interaction']
    if (typeof interaction !== 'object' || interaction === null) throw new Error('fixture')
    Reflect.set(interaction, 'subscribe', () => new Promise<never>(() => undefined))
    const controller = controllerFor([hanging.peer], async () => hanging.peer)
    void controller.start()
    await vi.waitFor(async () => {
      const nodes = await controller.listNodes()
      expect(nodes.map((n) => n.online)).toEqual([null])
    })
  })

  it('is false once the first attempt ended without a session', async () => {
    const down = fakePeer({ nodeId: '7', interviewed: true, online: false })
    const controller = controllerFor([down.peer], async () => down.peer)
    await controller.start()
    const nodes = await controller.listNodes()
    expect(nodes.map((n) => n.online)).toEqual([false])
    await controller.stop()
  })
})

describe('a node that cannot be taken off the fabric is reported, never silently dropped', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  async function failInterview(node: FakePeerHandle) {
    vi.useFakeTimers()
    const phases: CommissionProgress[] = []
    const lines: LoggedLine[] = []
    const controller = controllerFor([node.peer], async () => node.peer, {
      phases,
      lines,
      interviewTimeoutMs: 1_000,
    })
    await controller.start()
    const outcome = controller.commissionNode('34970112332').then(
      () => null,
      (err: unknown) => err,
    )
    await vi.advanceTimersByTimeAsync(1_500)
    return { controller, phases, lines, error: await outcome }
  }

  it('a decommission that works leaves the peer to the device round trip: no local delete', async () => {
    const node = fakePeer({ nodeId: '7', interviewed: false })
    const { controller, phases, error } = await failInterview(node)
    expect(node.decommissioned()).toBe(1)
    expect(node.deleted()).toBe(0)
    expect(phases.at(-1)?.fabricLeftOnDevice).toBeUndefined()
    expect(error instanceof MatterCommissioningError && error.fabricLeftOnDevice).toBe(false)
    await controller.stop()
  })

  it('a failed decommission says the device keeps its fabric slot, then drops the local peer', async () => {
    const node = fakePeer({
      nodeId: '7',
      interviewed: false,
      decommission: new Error('device unreachable'),
    })
    const { controller, phases, lines, error } = await failInterview(node)
    expect(node.decommissioned()).toBe(1)
    expect(node.deleted()).toBe(1)
    const last = phases.at(-1)
    expect(last?.fabricLeftOnDevice).toBe(true)
    expect(last?.message).toContain(FABRIC_LEFT_ON_DEVICE_HINT)
    expect(error instanceof MatterCommissioningError && error.fabricLeftOnDevice).toBe(true)
    expect(error instanceof Error && error.message).toContain(FABRIC_LEFT_ON_DEVICE_HINT)
    expect(lines.some((l) => l.level === 'warn' && l.message.includes('fabric slot'))).toBe(true)
    await controller.stop()
  })

  it('removeNode on a peer with no decommission method fails and never deletes locally', async () => {
    const node = fakePeer({
      nodeId: '7',
      interviewed: true,
      decommission: 'none',
    })
    const controller = controllerFor([node.peer], async () => node.peer)
    await controller.start()
    await expect(controller.removeNode('7')).rejects.toThrow(/decommission/)
    expect(node.deleted()).toBe(0)
    await controller.stop()
  })
})

describe('a node is re-interviewed on request', () => {
  it('reads the whole node again and answers the structure it now exposes', async () => {
    const node = fakePeer({ nodeId: '7', interviewed: false })
    let reads = 0
    const interaction = node.peer['interaction']
    if (typeof interaction !== 'object' || interaction === null) throw new Error('fixture')
    Reflect.set(interaction, 'read', async () => {
      reads += 1
      node.interview()
      return []
    })
    const controller = controllerFor([node.peer], async () => node.peer)
    await controller.start()
    expect((await controller.listNodes())[0]?.endpoints.map((e) => e.endpointId)).toEqual([0])
    const fresh = await controller.reinterviewNode('7')
    expect(reads).toBe(1)
    expect(fresh?.endpoints.map((e) => e.endpointId)).toEqual([0, 1])
    expect(await controller.reinterviewNode('99')).toBeNull()
    await controller.stop()
  })
})
