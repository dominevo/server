/**
 * The notification centre's side of `node-removal-hook` (#265): forgetting a
 * node closes every open system state whose subject node it was; other nodes'
 * states stay; the hub is refused; a node with nothing open answers zero.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { createNcNodeRemovalHook } from '../node-removal.js'
import {
  NcSystemStateLedger,
  type NcSystemStateRow,
  type NcSystemStateRowPort,
  updateStateKey,
} from '../state-summary/system-state-ledger.js'

function mapPort(): NcSystemStateRowPort & { readonly rows: Map<string, NcSystemStateRow> } {
  const rows = new Map<string, NcSystemStateRow>()
  return {
    rows,
    get: (key) => rows.get(key),
    put: (row) => {
      rows.set(row.key, row)
    },
    remove: (key) => {
      rows.delete(key)
    },
    all: () => [...rows.values()],
    answered: () => true,
    deferWhileOpen: () => undefined,
  }
}

function world() {
  const port = mapPort()
  const ledger = new NcSystemStateLedger({ rows: port })
  ledger.observe(
    { kind: 'addon-crash-loop', subject: 'addon-crash:agent-1:r1', nodeId: 'agent-1', data: {} },
    1,
  )
  ledger.observe(
    {
      kind: 'node-inference-unavailable',
      subject: 'node-inference:agent-1',
      nodeId: 'agent-1',
      data: {},
    },
    1,
  )
  ledger.observe(
    { kind: 'addon-crash-loop', subject: 'addon-crash:agent-2:r1', nodeId: 'agent-2', data: {} },
    1,
  )
  ledger.observe({ kind: 'stream-offline', subject: 'stream:20', deviceId: 20, data: {} }, 1)
  ledger.observeUpdateList(
    {
      target: 'addon',
      nodeIds: ['agent-1', 'agent-2'],
      rows: [
        { packageName: 'p', currentVersion: '1', latestVersion: '2', nodeId: 'agent-1' },
        { packageName: 'p', currentVersion: '1', latestVersion: '2', nodeId: 'agent-2' },
      ],
    },
    1,
  )
  const hook = createNcNodeRemovalHook({
    closeNodeState: (nodeId) => ledger.closeNodeRows(nodeId),
    logger: makeSilentLogger(),
  })
  return { port, hook }
}

describe('notification-center node-removal-hook', () => {
  it('closes the open states of the forgotten node only', async () => {
    const w = world()
    const r = await w.hook.onNodeRemoved({ nodeId: 'agent-1', removedAt: 1 })
    expect(r.counts).toEqual({ 'nc-system-state': 3 })
    expect([...w.port.rows.keys()].sort()).toEqual(
      ['addon-crash:agent-2:r1', 'stream:20', updateStateKey('addon', 'agent-2', 'p')].sort(),
    )
  })

  it('is a no-op when nothing is open, and refuses the hub', async () => {
    const w = world()
    expect((await w.hook.onNodeRemoved({ nodeId: 'agent-9', removedAt: 1 })).counts).toEqual({
      'nc-system-state': 0,
    })
    expect((await w.hook.onNodeRemoved({ nodeId: 'hub', removedAt: 1 })).counts).toEqual({
      'nc-system-state': 0,
    })
    expect(w.port.rows.size).toBe(6)
  })
})
