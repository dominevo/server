import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VIEWER_BRIDGE_GLOBAL, VIEWER_BRIDGE_KEYS, VIEWER_IPC } from '@dominevo/viewer-bridge'

const exposed: { name: string; api: Record<string, unknown> }[] = []
const invoke = vi.fn(async (_channel: string, ..._args: unknown[]) => undefined)

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (name: string, api: Record<string, unknown>) => {
      exposed.push({ name, api })
    },
  },
  ipcRenderer: {
    invoke: (channel: string, ...args: unknown[]) => invoke(channel, ...args),
    sendSync: () => '9.9.9',
  },
}))

describe('the bridge the bundled viewer sees (preload-viewer)', () => {
  beforeEach(async () => {
    exposed.length = 0
    invoke.mockClear()
    vi.resetModules()
    await import('../preload-viewer')
  })

  it('exposes exactly these keys under window.dominevoDesktop — nothing else', () => {
    expect(exposed).toHaveLength(1)
    expect(exposed[0]?.name).toBe('dominevoDesktop')
    expect(VIEWER_BRIDGE_GLOBAL).toBe('dominevoDesktop')
    // Adding a key to the bridge means editing this list on purpose.
    expect(Object.keys(exposed[0]?.api ?? {}).sort()).toEqual([
      'ackMigratedHubUrls',
      'bridgeApi',
      'browseHubs',
      'migratedHubUrls',
      'openAuthSession',
      'prepareHub',
      'shellVersion',
    ])
    expect([...VIEWER_BRIDGE_KEYS].sort()).toEqual(Object.keys(exposed[0]?.api ?? {}).sort())
  })

  it('carries no way to accept a certificate or write a pin', () => {
    for (const key of Object.keys(exposed[0]?.api ?? {})) {
      expect(key).not.toMatch(/trust|accept|pin|cert|fingerprint/i)
    }
    for (const channel of Object.values(VIEWER_IPC)) {
      expect(channel).not.toMatch(/trust|accept|pin|cert|fingerprint/i)
    }
  })

  it('routes each method to its own channel and exposes the shell version', async () => {
    const api = exposed[0]?.api ?? {}
    expect(api['shellVersion']).toBe('9.9.9')
    expect(typeof api['bridgeApi']).toBe('number')
    await (api['browseHubs'] as () => Promise<unknown>)()
    await (api['prepareHub'] as (u: string) => Promise<unknown>)('https://hub.lan')
    await (api['openAuthSession'] as (u: string) => Promise<unknown>)('https://hub.lan/login')
    await (api['migratedHubUrls'] as () => Promise<unknown>)()
    await (api['ackMigratedHubUrls'] as () => Promise<unknown>)()
    expect(invoke.mock.calls.map((c) => c[0])).toEqual([
      VIEWER_IPC.browseHubs,
      VIEWER_IPC.prepareHub,
      VIEWER_IPC.openAuthSession,
      VIEWER_IPC.migratedHubUrls,
      VIEWER_IPC.ackMigratedHubUrls,
    ])
    expect(invoke.mock.calls[1]?.[1]).toBe('https://hub.lan')
  })
})
