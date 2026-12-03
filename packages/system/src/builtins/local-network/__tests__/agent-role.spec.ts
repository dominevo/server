/**
 * planning#858 — an agent boots `local-network` only for `egress-routes`. It registers that cap
 * and nothing else, and starts none of the hub's network behaviour (mDNS, LAN HTTP, discovery
 * watcher, address palette), so a hub-side `local-network` singleton reader is never handed an
 * agent's instance.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { makeInMemoryRecords } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubAddonContext } from './addon-context-stub.js'
import { makeMigrationsApi } from './migrations-api.js'
import { LocalNetworkAddon } from '../local-network.addon.js'

const ciao = vi.hoisted(() => ({ publish: vi.fn() }))
vi.mock('../hub-mdns-ciao.js', () => ({
  createCiaoPublisher: () => ({ publish: ciao.publish }),
}))

function makeLogger(): IScopedLogger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn().mockReturnThis(),
    withTags: vi.fn().mockReturnThis(),
  }
}

class ProbedAddon extends LocalNetworkAddon {
  fireConfigChanged(): Promise<void> {
    return this.onConfigChanged()
  }
}

async function boot(dataDir: string, localNodeId: string) {
  const writeAddonStore = vi.fn(async () => undefined)
  const subscribe = vi.fn(() => () => undefined)
  const getSection = vi.fn(async () => ({ port: 4443 }))
  const mem = makeInMemoryRecords()
  const ctx = stubAddonContext({
    id: 'local-network',
    logger: makeLogger(),
    eventBus: { emit: vi.fn(), subscribe },
    addonConfig: {},
    dataDir,
    records: mem.records,
    kernel: { localNodeId },
    api: makeMigrationsApi(),
    settings: {
      readAddonStore: vi.fn(async () => ({})),
      writeAddonStore,
      readDeviceStore: vi.fn(async () => ({})),
      writeDeviceStore: vi.fn(async () => undefined),
      getSection,
      setSection: vi.fn(async () => undefined),
    },
  })
  const addon = new ProbedAddon()
  const result = await addon.initialize(ctx)
  const providers = result && 'providers' in result && result.providers ? result.providers : []
  return {
    addon,
    names: providers.map((r) => r.capability.name),
    writeAddonStore,
    subscribe,
    getSection,
  }
}

describe('local-network on an agent', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ln-agent-'))
    ciao.publish.mockReset()
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('registers egress-routes and NOT local-network, and touches no hub behaviour', async () => {
    const agent = await boot(dir, 'little-unraid')
    expect(agent.names).toEqual(['egress-routes'])
    expect(agent.writeAddonStore).not.toHaveBeenCalled()
    expect(agent.subscribe).not.toHaveBeenCalled()
    expect(ciao.publish).not.toHaveBeenCalled()
    await agent.addon.shutdown()
  })

  it('a config change on an agent starts no mDNS, LAN access or discovery watcher', async () => {
    const agent = await boot(dir, 'little-unraid')
    await agent.addon.fireConfigChanged()
    expect(ciao.publish).not.toHaveBeenCalled()
    expect(agent.writeAddonStore).not.toHaveBeenCalled()
    expect(agent.subscribe).not.toHaveBeenCalled()
    expect(agent.getSection).not.toHaveBeenCalled()
    await agent.addon.shutdown()
  })

  it('on the hub still registers both', async () => {
    const hub = await boot(dir, 'hub')
    expect([...hub.names].sort()).toEqual(['egress-routes', 'local-network'])
    await hub.addon.shutdown()
  })
})
