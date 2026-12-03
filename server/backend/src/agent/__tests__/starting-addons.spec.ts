/**
 * A core addon running `initialize()` in the agent's main process is registered with the hub
 * BEFORE it starts (planning#858): its init may forward to the hub stamped with its id, and the
 * hub drops a stamp the sender's registration does not list.
 */
import {
  buildNodeManifest,
  type RegisteredAddonManifest,
  type RegisterNodeParams,
} from '@dominevo/server/system'
import { describe, expect, it } from 'vitest'
import { createAgentHubRegistration } from '../agent-hub-registration.js'
import { createStartingAddons, startingAddonEntries } from '../starting-addons.js'

function isRegisterNodeParams(value: unknown): value is RegisterNodeParams {
  return typeof value === 'object' && value !== null && 'addons' in value
}

interface Boot {
  readonly acked: RegisterNodeParams[]
  readonly starting: ReturnType<typeof createStartingAddons>
  readonly reg: ReturnType<typeof createAgentHubRegistration>
  readonly loaded: string[]
}

function boot(): Boot {
  const acked: RegisterNodeParams[] = []
  const loaded: string[] = []
  const starting: { current: ReturnType<typeof createStartingAddons> | null } = { current: null }
  const reg = createAgentHubRegistration({
    buildManifest: () => {
      const own = loaded.map((addonId) => ({ addonId, capabilities: ['x'] }))
      return buildNodeManifest('agent-a', [
        ...own,
        ...startingAddonEntries(starting.current?.ids() ?? [], own),
      ])
    },
    broker: () => ({
      call: async (_action, params) => {
        if (!isRegisterNodeParams(params)) throw new Error('not a registerNode call')
        acked.push(params)
        return { ok: true }
      },
    }),
    log: () => undefined,
  })
  const registry = createStartingAddons((reason) => reg.trigger(reason))
  starting.current = registry
  return { acked, starting: registry, reg, loaded }
}

describe('starting core addons', () => {
  it('the manifest the hub acked before initialize() lists the starting addon, with no capabilities', async () => {
    const b = boot()

    b.starting.begin('local-network')
    await b.reg.settled()

    const listed = b.acked.at(-1)?.addons.find((a) => a.addonId === 'local-network')
    expect(listed?.capabilities).toEqual([])
  })

  it('an addon that failed init is no longer listed, and the registration is sent again', async () => {
    const b = boot()
    b.starting.begin('local-network')
    await b.reg.settled()
    b.starting.fail('local-network')
    await b.reg.settled()
    expect(b.acked).toHaveLength(2)
    expect(b.acked.at(-1)?.addons.map((a) => a.addonId)).not.toContain('local-network')
  })

  it('a finished addon is listed once, from loadedAddons', () => {
    const listed: RegisteredAddonManifest[] = [
      { addonId: 'local-network', capabilities: ['egress-routes'] },
    ]
    expect(startingAddonEntries(['local-network'], listed)).toEqual([])
  })
})
