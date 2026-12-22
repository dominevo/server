/**
 * The occupancy audit's registry port: what it answers on a node that is not the one the registry
 * runs on (planning#1392). The registry is fed only on the post-processing node and a ledger is
 * node-local, so any other node would read an EMPTY ledger and call the silence "no events".
 */
import { describe, expect, it } from 'vitest'
import { makeAnalyticsRecords } from '../../../__tests__/fake-records.js'
import { makeLogRecorder } from '../../../__tests__/test-helpers.js'
import { buildParkedRegistryEvent } from '../../../pipeline/stationary/registry-event-recorder.js'
import { wireParkedRegistryEventLedger } from '../../../store/event-ledger-wiring.js'
import { ParkedRegistryEventStore } from '../../../store/parked-registry-event-store.js'
import { readRegistryEvents } from '../registry-events.js'

const T0 = 1_800_000_000_000

async function openStore(): Promise<ParkedRegistryEventStore> {
  const world = await makeAnalyticsRecords()
  const store = new ParkedRegistryEventStore({
    logger: makeLogRecorder().logger,
    ledger: wireParkedRegistryEventLedger({ records: world.records }),
    now: () => T0 - 1000,
  })
  await store.markOpen()
  await store.append(
    buildParkedRegistryEvent({ kind: 'retired', at: T0, deviceId: 4, entryId: 'e1' }),
  )
  return store
}

describe('readRegistryEvents', () => {
  it('reads the ledger on the post-processing node', async () => {
    const out = await readRegistryEvents(
      { store: await openStore(), isPostProcessingNode: true, designatedNode: async () => 'hub' },
      { deviceId: 4, from: T0 - 500, to: T0 + 500 },
    )
    expect(out).toMatchObject({ ok: true, value: { complete: true, incompleteReasons: [] } })
  })

  it('on any other node it is unreadable and names the node that holds the registry, never an empty complete answer', async () => {
    const out = await readRegistryEvents(
      {
        store: await openStore(),
        isPostProcessingNode: false,
        designatedNode: async () => 'agent-2',
      },
      { deviceId: 4, from: T0 - 500, to: T0 + 500 },
    )
    expect(out.ok).toBe(false)
    expect(out.ok ? '' : out.reason).toContain('agent-2')
  })

  it('without a ledger it says so', async () => {
    const out = await readRegistryEvents(
      { store: null, isPostProcessingNode: true, designatedNode: async () => 'hub' },
      { deviceId: 4, from: 0, to: 1 },
    )
    expect(out).toMatchObject({ ok: false })
  })
})
