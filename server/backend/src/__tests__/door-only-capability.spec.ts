/**
 * Another node is refused a capability only its door on the hub asks (planning#1662), by both ways
 * into the hub: `$hub-cap-fwd`, and the service of an addon of the hub process. The hub's own call
 * passes.
 */
import {
  builderMountedCapNames,
  CapabilityRegistry,
  createHubCapForwardService,
  HUB_CAP_FWD_ACTION,
} from '@dominevo/server/system'
import {
  type AddonDeclaration,
  automationHostCapability,
  BaseAddon,
  type IScopedLogger,
  resolveCapMount,
} from '@dominevo/types'
import { ServiceBroker } from 'moleculer'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { remoteForwardRefusal } from '../api/trpc/core-cap-bridge.js'
import { hubAddonService } from '../core/moleculer/hub-addon-service.js'

class Tides extends BaseAddon {
  readonly id = 'tides'
  constructor() {
    super({})
  }
  protected async onInitialize(): Promise<void> {}
}

const id = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`
const broker = (nodeID: string): ServiceBroker =>
  new ServiceBroker({ nodeID, namespace: `door-only-${id}`, transporter: 'Fake', logger: false })
const hub = broker(`hub-${id}`)
const agent = broker(`agent-${id}`)
const listItems = vi.fn(async () => ({ items: [], removed: [] }))
const forwarded = vi.fn(async () => 'answered')
const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}
const ACTION = 'tides.service-source.listItems'
const input = { service: 'tides', forUserId: 'anna' }

beforeAll(async () => {
  const declaration: AddonDeclaration = {
    id: 'tides',
    name: 'Tides',
    entry: './index.js',
    capabilities: [{ name: 'service-source' }],
  }
  hub.createService(createHubCapForwardService(forwarded, { refuseCall: remoteForwardRefusal }))
  hub.createService(
    hubAddonService(
      new Tides(),
      declaration,
      new CapabilityRegistry(logger),
      new Map([['service-source', { listItems }]]),
    ),
  )
  await hub.start()
  await agent.start()
  await agent.waitForServices(['$hub-cap-fwd', 'tides'], 10_000)
}, 30_000)

afterAll(async () => {
  await agent.stop()
  await hub.stop()
})

it('another node does not ask a source of services, by either way in', async () => {
  await expect(agent.call(ACTION, input)).rejects.toMatchObject({ code: 403 })
  await expect(
    agent.call(HUB_CAP_FWD_ACTION, {
      capName: 'service-source',
      method: 'listItems',
      args: input,
    }),
  ).rejects.toMatchObject({ code: 403 })
  expect(listItems).not.toHaveBeenCalled()
  expect(forwarded).not.toHaveBeenCalled()
})

it('another node does not feed the automation host, by the forward into the hub', async () => {
  const args = { storeLoaded: true, blocks: [], restartBlockIds: [] }
  await expect(
    agent.call(HUB_CAP_FWD_ACTION, { capName: 'automation-host', method: 'applyBlocks', args }),
  ).rejects.toMatchObject({ code: 403 })
  expect(forwarded).not.toHaveBeenCalled()
})

it('the hub itself does', async () => {
  await expect(hub.call(ACTION, input)).resolves.toEqual({ items: [], removed: [] })
})

it('the automation host has no HTTP route at all', () => {
  expect(resolveCapMount(automationHostCapability).kind).toBe('skip')
  // The mounted names are the router keys: camelCase, never the capability's own name.
  expect(builderMountedCapNames()).not.toContain('automationHost')
  expect(builderMountedCapNames()).toContain('coreBlocks')
})
