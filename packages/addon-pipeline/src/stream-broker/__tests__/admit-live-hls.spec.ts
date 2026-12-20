/**
 * `StreamBrokerManager.admitLiveHls` (planning#1359 P3/P4): a camera whose source lives on another
 * node is admitted here and judged by that node when the relay is offered (it has the slots, the
 * sleeping-battery facts and the ffmpeg budget; this hub has none of them), and a camera with no
 * profile slot on THIS node has no source, logged with the camera tag (D391).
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
  it('admits a camera held by another node: the owning node decides when the relay is offered', async () => {
    const r = rig('agent-1')
    // This hub has no slot for the camera: a local lookup would say `no-source`.
    const admission = await r.manager.admitLiveHls(INPUT)
    expect(admission).toEqual({ admit: true })
    expect(r.log.debug).toHaveBeenCalledWith(
      expect.stringContaining('admission is the owning node'),
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
  })

  it('a local camera with no profile slot is no-source', async () => {
    const r = rig('hub-node')
    const admission = await r.manager.admitLiveHls(INPUT)
    expect(admission).toMatchObject({ admit: false, reason: 'no-source' })
  })
})
