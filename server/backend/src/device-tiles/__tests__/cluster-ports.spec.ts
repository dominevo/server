/**
 * The cluster reads of the widgets on the wiring the hub runs (planning#1669): the real registry,
 * `MoleculerService`, node registry and `nodes` provider, with one agent that registers itself. Only
 * the wire is `Fake`, and the providers at its ends answer fixed figures. No node list is written
 * here: a port that reads one nobody serves is seen as empty.
 *
 * Disarm: in `cluster-ports.ts` read `nodes` from the registry and every node case fails; answer an
 * agent's metrics from `getSingletonForNode` and the agent answers nothing; take the disk out of the
 * provider and both nodes have none.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import {
  AGENT_CAP_FWD_SERVICE,
  type AgentCapForwardParams,
  CapabilityRegistry,
  NativeMetricsProvider,
  setProcessMeshPeerTransportLookup,
} from '@dominevo/server/system'
import { ALL_CAPABILITY_DEFINITIONS, type IScopedLogger } from '@dominevo/types'
import { type Context, ServiceBroker } from 'moleculer'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { manifestsOnTheHub } from '../../__tests__/support/shipped-manifests.js'
import { AgentRegistryService } from '../../core/agent/agent-registry.service.js'
import { CapabilityService } from '../../core/capability/capability.service.js'
import type { ConfigService } from '../../core/config/config.service.js'
import type { EventBusService } from '../../core/events/event-bus.service.js'
import type { LoggingService } from '../../core/logging/logging.service.js'
import { hubAddonPlacements } from '../../core/moleculer/agent-caller-stamp.js'
import { MoleculerService } from '../../core/moleculer/moleculer.service.js'
import type { StreamProbeService } from '../../core/streaming/stream-probe.service.js'
import { type ClusterPorts, clusterPorts } from '../cluster-ports.js'
import { NO_FIGURES } from '../health/node-resources.js'
import { REAL_CLOCK } from '../shared-read.js'

const mesh = vi.hoisted(() => ({
  namespace: `cluster-ports-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
}))

vi.mock('@dominevo/server/system', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/server/system')>()
  const { ServiceBroker: Broker } = await import('moleculer')
  return {
    ...actual,
    createBroker: () =>
      new Broker({
        nodeID: 'hub',
        namespace: mesh.namespace,
        transporter: 'Fake',
        logger: false,
      }),
  }
})

const AGENT = 'agent-one'
const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

/**
 * One node's `metrics-provider`: the REAL one, measuring this machine, so a figure it does not answer
 * is not here either. Only the load tells which node answered.
 */
function metrics(load: number) {
  const real = new NativeMetricsProvider(tmpdir())
  return {
    getCached: async () => {
      const { cpu, ...rest } = await real.collectSnapshot()
      return { ...rest, cpu: { ...cpu, loadAvg: [load, 0, 0] } }
    },
    getCurrent: () => real.getCurrent(),
  }
}
const runnerLoad = (attachedCameras: number) => ({
  getLocalLoad: async () => ({ attachedCameras, avgInferenceFps: 5 }),
})

const bus = {
  emit: () => undefined,
  subscribe: () => () => undefined,
  getRecent: () => [],
  attachBroker: () => undefined,
} as unknown as EventBusService

describe('the cluster ports of the widgets, on the wiring the hub runs', () => {
  // The hub's node id is `hub`, as in production: its socket gets a folder of its own.
  const tmp = mkdtempSync('/tmp/cp-')
  const tmpBefore = process.env['TMPDIR']
  process.env['TMPDIR'] = tmp

  const registry = new CapabilityRegistry(logger)
  registry.ready()
  for (const cap of ALL_CAPABILITY_DEFINITIONS) registry.declareCapability(cap)
  const capability = new CapabilityService()
  capability.setRegistry(registry)
  const hub = new MoleculerService(
    bus,
    { get: () => undefined, readAddonGlobalStrict: () => ({}) } as unknown as ConfigService,
    { createLogger: () => logger, writeFromWorker: () => undefined } as unknown as LoggingService,
    capability,
    {} as unknown as StreamProbeService,
  )
  const agent = new ServiceBroker({
    nodeID: AGENT,
    namespace: mesh.namespace,
    transporter: 'Fake',
    logger: false,
  })
  let ports: ClusterPorts
  let freshPorts: () => ClusterPorts
  let agents: AgentRegistryService

  beforeAll(async () => {
    registry.registerProvider('metrics-provider', 'metrics-native', metrics(1))
    registry.registerProvider('pipeline-runner', 'pipeline-runner', runnerLoad(2))
    const served: Readonly<Record<string, Readonly<Record<string, () => Promise<unknown>>>>> = {
      'metrics-provider': metrics(7),
      'pipeline-runner': runnerLoad(3),
    }
    agent.createService({ name: '$agent', actions: { status: () => ({ name: 'Agent one' }) } })
    agent.createService({
      name: AGENT_CAP_FWD_SERVICE,
      actions: {
        forward: (ctx: Context<AgentCapForwardParams>) =>
          served[ctx.params.capName]?.[ctx.params.method]?.(),
      },
    })
    await hub.onModuleInit()
    setProcessMeshPeerTransportLookup({
      transportOf: () => 'tls',
      isVerifiedPeer: (nodeId) => nodeId === AGENT,
    })
    hub.setHubAddonPlacements(() => hubAddonPlacements(manifestsOnTheHub()))
    await agent.start()
    await agent.waitForServices(['$hub'], 10_000)
    await agent.call('$hub.registerNode', {
      nodeId: AGENT,
      addons: [
        { addonId: 'metrics-native', capabilities: ['metrics-provider'] },
        { addonId: 'pipeline-runner', capabilities: ['pipeline-runner'] },
      ],
    })
    await hub.broker.waitForServices(['$agent', AGENT_CAP_FWD_SERVICE], 10_000)
    agents = new AgentRegistryService(bus, hub, capability)
    freshPorts = () =>
      clusterPorts({
        registry,
        agentRegistry: agents,
        moleculer: hub,
        serverUpdate: null,
        figuresOf: (nodeId) => ({ ...NO_FIGURES, celsius: nodeId === AGENT ? 71 : 40 }),
        logger,
        // Time stands still: what is held stays held.
        clock: { ...REAL_CLOCK, now: () => 1_000 },
      })
    ports = freshPorts()
  }, 30_000)

  afterAll(async () => {
    setProcessMeshPeerTransportLookup(null)
    await agent.stop()
    await hub.onModuleDestroy()
    if (tmpBefore === undefined) delete process.env['TMPDIR']
    else process.env['TMPDIR'] = tmpBefore
    rmSync(tmp, { recursive: true, force: true })
  })

  it('the nodes are the ones of the cluster, for the values and for the summaries', async () => {
    expect(await ports.clusterMetrics.nodeMetric(undefined, 'nodes-online')).toMatchObject({
      status: 'ok',
      value: 2,
    })
    const directory = await ports.health.directory()
    expect(directory?.nodes.map(({ id, isOnline }) => [id, isOnline])).toEqual(
      expect.arrayContaining([
        ['hub', true],
        [AGENT, true],
      ]),
    )
  })

  it('the values and the summaries share ONE read of the node list', async () => {
    const { clusterMetrics, health } = freshPorts()
    const read = vi.spyOn(agents, 'listNodeDirectory')
    await Promise.all([
      clusterMetrics.nodeMetric(undefined, 'nodes-online'),
      clusterMetrics.nodeMetric('hub', 'temperature'),
      health.directory(),
    ])
    await clusterMetrics.nodeMetric(AGENT, 'temperature')
    expect(read).toHaveBeenCalledTimes(1)
    read.mockRestore()
  })

  it.each([
    ['hub', { load: 1, temperature: 40 }],
    [AGENT, { load: 7, temperature: 71 }],
  ])('%s answers its own load, temperature and disk', async (nodeId, own) => {
    for (const [metric, value] of Object.entries(own)) {
      expect(await ports.clusterMetrics.nodeMetric(nodeId, metric), metric).toMatchObject({
        status: 'ok',
        value,
      })
    }
    const disk = await ports.clusterMetrics.nodeMetric(nodeId, 'disk')
    expect(disk).toMatchObject({ status: 'ok', unit: '%' })
    expect(disk.status === 'ok' ? disk.value : null).toBeGreaterThan(0)
  })

  it('every node that runs the analysis is asked for its own load', async () => {
    expect([...ports.health.runners()].toSorted()).toEqual([AGENT, 'hub'])
    expect(await ports.health.loadOf('hub')).toMatchObject({ attachedCameras: 2 })
    expect(await ports.health.loadOf(AGENT)).toMatchObject({ attachedCameras: 3 })
  })

  it('what an addon serves is read from the registry, from the moment it is there', () => {
    const { standing, storage, recordings } = ports.health
    const served = [
      ['notification-rules', standing],
      ['storage', storage],
      ['recording-archive', recordings],
    ] as const
    for (const [capName, port] of served) {
      expect(port(), capName).toBeNull()
      const provider = {}
      registry.registerProvider(capName, 'an-addon', provider)
      expect(port(), capName).toBe(provider)
    }
  })
})
