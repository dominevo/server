/**
 * D49 for the Unraid integrations: a read that failed, came back empty or held no usable
 * connection changes nothing about devices. They are removed only on an explicit
 * Deleted/Disabled event that names the integration.
 */
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  UnraidReconciler,
  type ReconcilerClients,
  type ReconcilerIntegration,
  type UnraidReconcilerDeps,
} from '../unraid-reconciler.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

const ADDON = 'provider-unraid'
const A: ReconcilerIntegration = { id: 'int-a', addonId: ADDON, name: 'A', enabled: true }
const B: ReconcilerIntegration = { id: 'int-b', addonId: ADDON, name: 'B', enabled: true }

function harness(
  list: () => Promise<readonly ReconcilerIntegration[]>,
  apply: (i: ReconcilerIntegration) => Promise<boolean> = async () => true,
  sweep?: Pick<UnraidReconcilerDeps, 'ownerIntegrationIds' | 'sweepOptions'>,
) {
  const live = new Set<string>(['int-a', 'int-b'])
  const removedDevices: string[] = []
  const clients: ReconcilerClients = {
    list: () => [...live],
    remove: async (id) => void live.delete(id),
  }
  const forgotten: string[] = []
  const reconciler = new UnraidReconciler({
    addonId: ADDON,
    logger,
    clients,
    listIntegrations: list,
    applySettings: apply,
    removeDevices: async (id) => {
      removedDevices.push(id)
      return 3
    },
    forgetIntegration: (id) => {
      forgotten.push(id)
    },
    ...sweep,
  })
  return { reconciler, live, removedDevices, forgotten }
}

describe('Unraid reconcile never removes devices on an unanswered read', () => {
  it('a failed list changes nothing', async () => {
    const h = harness(async () => {
      throw new Error('list down')
    })
    await h.reconciler.onLifecycle('enabled', null)
    expect(h.removedDevices).toEqual([])
    expect([...h.live].sort()).toEqual(['int-a', 'int-b'])
  })

  it('settings that throw or hold no connection leave devices and the client alone', async () => {
    const h = harness(
      async () => [A, B],
      async (i) => {
        if (i.id === 'int-a') throw new Error('boom')
        return false
      },
    )
    await h.reconciler.onLifecycle('enabled', 'int-a')
    expect(h.removedDevices).toEqual([])
    expect([...h.live].sort()).toEqual(['int-a', 'int-b'])
  })

  it('an empty list removes no devices on an Enabled event', async () => {
    const h = harness(async () => [])
    await h.reconciler.onLifecycle('enabled', 'int-b')
    expect(h.removedDevices).toEqual([])
  })

  it('an explicit Deleted names the integration and removes only its devices', async () => {
    const h = harness(async () => [B])
    await h.reconciler.onLifecycle('deleted', 'int-a')
    expect(h.removedDevices).toEqual(['int-a'])
    expect(h.live.has('int-a')).toBe(false)
    expect(h.live.has('int-b')).toBe(true)
  })

  it('a Deleted integration is forgotten; a Disabled one is not, it can come back', async () => {
    const h = harness(async () => [B])
    await h.reconciler.onLifecycle('disabled', 'int-a')
    expect(h.forgotten).toEqual([])
    await h.reconciler.onLifecycle('deleted', 'int-a')
    expect(h.forgotten).toEqual(['int-a'])
  })
})

describe('Unraid orphan sweep: an integration deleted while the addon was down', () => {
  it('is forgotten when its devices are removed, on the second concordant read only', async () => {
    let now = 1_000_000
    const h = harness(async () => [A, B], undefined, {
      ownerIntegrationIds: async () => ['int-a', 'int-gone'],
      sweepOptions: { minIntervalMs: 60_000, now: () => now },
    })
    await h.reconciler.reconcile()
    expect(h.removedDevices).toEqual([])
    expect(h.forgotten).toEqual([])

    now += 61_000
    await h.reconciler.reconcile()
    h.reconciler.dispose()
    expect(h.removedDevices).toEqual(['int-gone'])
    expect(h.forgotten).toEqual(['int-gone'])
  })
})
