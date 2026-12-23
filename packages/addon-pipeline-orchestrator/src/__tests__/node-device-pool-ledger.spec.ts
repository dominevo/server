/**
 * Placement and refusal agree (planning#1435). A node whose last device read
 * left NO eligible device while the default pool is an excluded device is
 * refused every camera at attach; placement must not hand it cameras either.
 * Both answers come from ONE read, over every state a device can be in.
 */
import type { InferenceDeviceDescriptor } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { resolveInferenceDeviceEligibility } from '../inference-device-model.js'
import type { StoredInferenceDevice } from '../inference-device-model.js'
import {
  isNodeInferenceUsable,
  NodeDevicePoolLedger,
  unusableNodeIds,
} from '../node-device-pool-ledger.js'
import { NodeInferenceUsabilityMirror } from '../node-inference-usability-mirror.js'

function probed(key: string, available = true): InferenceDeviceDescriptor {
  const [backend = 'cuda', device = '0'] = key.split(':')
  return { key, backend, device, format: 'onnx', runtime: 'python', score: 1, available }
}

function read(
  probe: readonly InferenceDeviceDescriptor[],
  stored: Record<string, StoredInferenceDevice>,
) {
  return resolveInferenceDeviceEligibility(probe, stored)
}

const GPU = 'cuda:0'

describe('NodeDevicePoolLedger — placement agrees with the refusal', () => {
  const table: ReadonlyArray<{
    readonly state: string
    readonly eligibility: ReturnType<typeof read>
    readonly servable: boolean
  }> = [
    { state: 'eligible', eligibility: read([probed(GPU)], {}), servable: true },
    {
      state: 'disabled, nothing else',
      eligibility: read([probed(GPU)], { [GPU]: { enabled: false } }),
      servable: false,
    },
    {
      state: 'disabled next to an eligible one',
      eligibility: read([probed(GPU), probed('cuda:1')], { [GPU]: { enabled: false } }),
      servable: true,
    },
    {
      state: 'unavailable, nothing else',
      eligibility: read([probed(GPU, false)], { [GPU]: { enabled: true } }),
      servable: false,
    },
    {
      state: 'absent (stored, not probed)',
      eligibility: read([], { [GPU]: { enabled: true } }),
      servable: false,
    },
    {
      state: 'cpu only, default',
      eligibility: read([probed('cpu:0')], {}),
      servable: true,
    },
    {
      state: 'cpu disabled by default next to a disabled accelerator',
      eligibility: read([probed(GPU), probed('cpu:0')], {
        [GPU]: { enabled: false },
        'cpu:0': { enabled: false },
      }),
      servable: false,
    },
  ]

  for (const row of table) {
    it(`${row.state}: servable=${row.servable}`, () => {
      const ledger = new NodeDevicePoolLedger()
      ledger.noteRead('n', row.eligibility, GPU)
      expect(ledger.hasNoServableDevice('n')).toBe(!row.servable)
      // The refusal side of the same read.
      const refused =
        Object.keys(row.eligibility.eligible).length === 0 && ledger.isDefaultPoolExcluded('n')
      expect(refused).toBe(!row.servable)
    })
  }

  it('a node never read, or whose probe came back empty, is never excluded', () => {
    const ledger = new NodeDevicePoolLedger()
    expect(ledger.hasNoServableDevice('n')).toBe(false)
    ledger.noteRead('n', read([probed(GPU)], { [GPU]: { enabled: false } }), GPU)
    expect(ledger.hasNoServableDevice('n')).toBe(true)
    ledger.noteUnread('n')
    expect(ledger.hasNoServableDevice('n')).toBe(false)
    expect(ledger.isDefaultPoolExcluded('n')).toBe(false)
  })

  it('the node recovers on the next read that finds a device', () => {
    const ledger = new NodeDevicePoolLedger()
    ledger.noteRead('n', read([probed(GPU)], { [GPU]: { enabled: false } }), GPU)
    ledger.noteRead('n', read([probed(GPU)], { [GPU]: { enabled: true } }), GPU)
    expect(ledger.hasNoServableDevice('n')).toBe(false)
  })

  it('lists the excluded nodes so the background refresher re-reads them', () => {
    const ledger = new NodeDevicePoolLedger()
    const off = read([probed(GPU)], { [GPU]: { enabled: false } })
    ledger.noteRead('b', off, GPU)
    ledger.noteRead('a', off, GPU)
    ledger.noteRead('c', read([probed(GPU)], {}), GPU)
    expect(ledger.noServableNodeIds()).toEqual(['a', 'b'])
  })

  it('forget drops both answers', () => {
    const ledger = new NodeDevicePoolLedger()
    ledger.noteRead('n', read([probed(GPU)], { [GPU]: { enabled: false } }), GPU)
    ledger.forget('n')
    expect(ledger.hasNoServableDevice('n')).toBe(false)
  })
})

describe('the node answers combine the armed mirror and the ledger', () => {
  const off = read([probed(GPU)], { [GPU]: { enabled: false } })
  const on = read([probed(GPU)], { [GPU]: { enabled: true } })

  function armedUnusable(mirror: NodeInferenceUsabilityMirror, nodeId: string): void {
    mirror.observe(nodeId, true)
    mirror.observe(nodeId, false)
    mirror.observe(nodeId, false)
  }

  it('usable only when BOTH say so', () => {
    const mirror = new NodeInferenceUsabilityMirror()
    const ledger = new NodeDevicePoolLedger()
    ledger.noteRead('off', off, GPU)
    armedUnusable(mirror, 'dead')
    expect(isNodeInferenceUsable(mirror, ledger, 'off')).toBe(false)
    expect(isNodeInferenceUsable(mirror, ledger, 'dead')).toBe(false)
    expect(isNodeInferenceUsable(mirror, ledger, 'fine')).toBe(true)
  })

  it('the refresher list is the union, so a switched-off node is READ AGAIN and comes back', () => {
    const mirror = new NodeInferenceUsabilityMirror()
    const ledger = new NodeDevicePoolLedger()
    ledger.noteRead('off', off, GPU)
    armedUnusable(mirror, 'dead')
    expect(unusableNodeIds(mirror, ledger)).toEqual(['dead', 'off'])
    // The operator re-enables a device; the re-read lands.
    ledger.noteRead('off', on, GPU)
    expect(unusableNodeIds(mirror, ledger)).toEqual(['dead'])
    expect(isNodeInferenceUsable(mirror, ledger, 'off')).toBe(true)
  })
})
