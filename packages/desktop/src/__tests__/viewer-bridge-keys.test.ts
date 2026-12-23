import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DESKTOP_BRIDGE_API,
  VIEWER_BRIDGE_GLOBAL,
  VIEWER_BRIDGE_KEYS,
  VIEWER_IPC,
} from '@dominevo/viewer-bridge'

const exposed: { name: string; api: Record<string, unknown> }[] = []
const on = vi.fn()
const removeListener = vi.fn()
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
    on: (channel: string, l: unknown) => on(channel, l),
    removeListener: (channel: string, l: unknown) => removeListener(channel, l),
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
      'appVersion',
      'bridgeApi',
      'browseHubs',
      'cancelAuthSession',
      'closeAppView',
      'downloadHubFile',
      'forgetHubCertificate',
      'holdKeys',
      'installUpdate',
      'migratedHubUrls',
      'onAppViewState',
      'onUpdateStatus',
      'openAppView',
      'openAuthSession',
      'prepareHub',
      'setAppViewBounds',
      'shellVersion',
      'updateStatus',
    ])
    expect([...VIEWER_BRIDGE_KEYS].sort()).toEqual(Object.keys(exposed[0]?.api ?? {}).sort())
  })

  it('carries no way to accept a certificate or write a pin', () => {
    // The one certificate method is the way OUT of a mismatch: it only forgets a pin.
    const forgetOnly = /^(forgetHubCertificate|dominevo:viewer:forget-hub-certificate)$/
    for (const key of Object.keys(exposed[0]?.api ?? {})) {
      if (!forgetOnly.test(key)) expect(key).not.toMatch(/trust|accept|pin|cert|fingerprint/i)
    }
    for (const channel of Object.values(VIEWER_IPC)) {
      if (!forgetOnly.test(channel)) {
        expect(channel).not.toMatch(/trust|accept|pin|cert|fingerprint/i)
      }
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
    await (api['openAppView'] as (r: unknown) => Promise<unknown>)({ a: 1 })
    await (api['setAppViewBounds'] as (v: string, b: unknown) => Promise<unknown>)('v1', { x: 0 })
    await (api['closeAppView'] as (v: string) => Promise<unknown>)('v1')
    await (api['forgetHubCertificate'] as (o: string) => Promise<unknown>)('https://hub.lan')
    await (api['appVersion'] as () => Promise<unknown>)()
    await (api['updateStatus'] as () => Promise<unknown>)()
    await (api['installUpdate'] as () => Promise<unknown>)()
    await (api['holdKeys'] as (k: readonly string[]) => Promise<unknown>)(['ctrl+r'])
    await (api['downloadHubFile'] as (r: unknown) => Promise<unknown>)({ url: 'https://hub.lan/f' })
    expect(DESKTOP_BRIDGE_API).toBe(4)
    expect(invoke.mock.calls.map((c) => c[0])).toEqual([
      VIEWER_IPC.browseHubs,
      VIEWER_IPC.prepareHub,
      VIEWER_IPC.openAuthSession,
      VIEWER_IPC.migratedHubUrls,
      VIEWER_IPC.ackMigratedHubUrls,
      VIEWER_IPC.openAppView,
      VIEWER_IPC.setAppViewBounds,
      VIEWER_IPC.closeAppView,
      VIEWER_IPC.forgetHubCertificate,
      VIEWER_IPC.appVersion,
      VIEWER_IPC.updateStatus,
      VIEWER_IPC.installUpdate,
      VIEWER_IPC.holdKeys,
      VIEWER_IPC.downloadHubFile,
    ])
    expect(invoke.mock.calls.at(-2)?.[1]).toEqual(['ctrl+r'])
    expect(invoke.mock.calls.at(-1)?.[1]).toEqual({ url: 'https://hub.lan/f' })
    expect(invoke.mock.calls[1]?.[1]).toBe('https://hub.lan')
  })

  it('subscribes to update status on its own channel and unsubscribes with the same handler', () => {
    const api = exposed[0]?.api ?? {}
    const seen: unknown[] = []
    const off = (api['onUpdateStatus'] as (l: (s: unknown) => void) => () => void)((s) =>
      seen.push(s),
    )
    expect(on).toHaveBeenCalledWith(VIEWER_IPC.updateStatusChanged, expect.any(Function))
    const handler = on.mock.calls.at(-1)?.[1] as (e: unknown, s: unknown) => void
    handler({}, { state: 'ready', version: '2.0.0' })
    expect(seen).toEqual([{ state: 'ready', version: '2.0.0' }])
    off()
    expect(removeListener).toHaveBeenCalledWith(VIEWER_IPC.updateStatusChanged, handler)
  })
})
