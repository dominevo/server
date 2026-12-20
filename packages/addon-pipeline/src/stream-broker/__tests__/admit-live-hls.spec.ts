/**
 * `StreamBrokerManager.admitLiveHls` (planning#1359 P3): a camera whose source lives on another
 * node is refused by name — cross-node LL-HLS is P4 — and a camera with no profile slot has no
 * source. Both refusals are logged with the camera tag (D391).
 */
import type { AddonApi } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'

import { FakeLogger } from '../live-hls/__tests__/fake-logger.js'
import { StreamBrokerManager } from '../stream-broker/stream-broker-manager.js'

function rig(ownerNodeId: string) {
  const log = new FakeLogger()
  const manager = new StreamBrokerManager(log)
  // Documented type boundary: `AddonApi` is the generated proxy of every capability route; the
  // manager reads one query from it here, and the other routes are never reached.
  const api = {
    pipelineOrchestrator: { getIngestOwner: { query: vi.fn(async () => ({ ownerNodeId })) } },
  } as unknown as AddonApi
  manager.setApiAccess(api, 'hub-node')
  return { manager, log }
}

const INPUT = { deviceId: 7, profile: 'low', intent: 'play' } as const

describe('StreamBrokerManager.admitLiveHls', () => {
  it('refuses a camera held by another node as source-unavailable, by name and logged', async () => {
    const r = rig('agent-1')
    const admission = await r.manager.admitLiveHls(INPUT)
    expect(admission).toMatchObject({ admit: false, reason: 'source-unavailable' })
    expect(admission.admit ? '' : admission.detail).toContain('agent-1')
    expect(r.log.info).toHaveBeenCalledWith(
      'live hls: refused — the camera is served by another node',
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
  })

  it('a local camera with no profile slot is no-source', async () => {
    const r = rig('hub-node')
    const admission = await r.manager.admitLiveHls(INPUT)
    expect(admission).toMatchObject({ admit: false, reason: 'no-source' })
  })
})
