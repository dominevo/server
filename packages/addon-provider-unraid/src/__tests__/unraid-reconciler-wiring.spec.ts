/**
 * The reconciler as the addon builds it, with the real broker: deleting an integration ends
 * the broker subscriptions held for it.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { settingsToConnection } from '../config.js'
import { UnraidBroker, type UnraidBrokerMessage } from '../unraid-broker.js'
import { UnraidClientRegistry } from '../unraid-client-registry.js'
import { unraidInstances } from '../unraid-node-resolver.js'
import { buildUnraidReconciler } from '../unraid-reconciler-wiring.js'
import type { ReconcilerIntegration, UnraidReconciler } from '../unraid-reconciler.js'
import {
  fakeClient,
  fakeServer,
  type FakeServer,
  type LogLine,
  recordingLogger,
} from './unraid-fake-server.js'

const ADDON = 'provider-unraid'
const ID = 'int_0049'

interface Wired {
  readonly reconciler: UnraidReconciler
  readonly broker: UnraidBroker
  readonly server: FakeServer
  readonly messages: UnraidBrokerMessage[]
  readonly lines: LogLine[]
  /** What the integration list answers from now on. */
  setListed: (listed: readonly ReconcilerIntegration[]) => void
}

/** `brokerBuilt: false`: the lifecycle event arrives before the addon built its broker. */
async function wired(options: { brokerBuilt: boolean }): Promise<Wired> {
  const server = fakeServer()
  const lines: LogLine[] = []
  const messages: UnraidBrokerMessage[] = []
  const logger = recordingLogger(lines)
  const registry = new UnraidClientRegistry(logger, {
    onConnected: () => undefined,
    onDisconnected: () => undefined,
    onPolled: (id) => {
      unraidInstances.emitSnapshot(id)
    },
    makeClient: () => fakeClient(server),
  })
  const connection = settingsToConnection({ host: 'tower.example.com', apiKey: 'k-secret' })
  const broker = new UnraidBroker({
    logger,
    instances: unraidInstances,
    listBrokerIds: () => registry.list(),
    emit: (message) => {
      messages.push(message)
    },
  })
  let listed: readonly ReconcilerIntegration[] = [
    { id: ID, addonId: ADDON, name: 'Tower', enabled: true },
  ]
  const reconciler = buildUnraidReconciler({
    addonId: ADDON,
    logger,
    clients: registry,
    listIntegrations: async () => listed,
    applySettings: async (integration) => {
      await registry.upsert(integration.id, integration.name, connection, false)
      return true
    },
    removeDevices: async () => 0,
    broker: () => (options.brokerBuilt ? broker : null),
  })
  await reconciler.reconcile()
  return {
    reconciler,
    broker,
    server,
    messages,
    lines,
    setListed: (next) => {
      listed = next
    },
  }
}

afterEach(() => {
  unraidInstances.clear()
})

describe('unraid reconciler wiring: a deleted integration and the broker', () => {
  it('its subscriptions are dropped: a later tick of that id reports nothing', async () => {
    const w = await wired({ brokerBuilt: true })
    await w.broker.toProvider().subscribe({ brokerId: ID, filter: { topic: 'vms' } })
    w.setListed([])
    await w.reconciler.onLifecycle('deleted', ID)

    const dropped = w.lines.find(
      (l) => l.message === 'unraid broker: subscriptions of a deleted server dropped',
    )
    expect(dropped?.extras?.meta).toMatchObject({ brokerId: ID, dropped: 1 })

    // The same id back with a changed list: the old subscription must not report it.
    w.server.vms = []
    w.setListed([{ id: ID, addonId: ADDON, name: 'Tower', enabled: true }])
    await w.reconciler.reconcile()
    unraidInstances.emitSnapshot(ID)
    expect(w.messages).toEqual([])
  })

  it('a delete that arrives before the broker is built is not an error', async () => {
    const w = await wired({ brokerBuilt: false })
    w.setListed([])
    await expect(w.reconciler.onLifecycle('deleted', ID)).resolves.toBeUndefined()
  })
})
