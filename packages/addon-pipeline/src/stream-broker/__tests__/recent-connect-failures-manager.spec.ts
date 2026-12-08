/**
 * StreamBrokerManager.listRecentWebrtcConnectFailures — the cap read behind the
 * public MCP's remote-playback diagnosis. It answers from the WebRTC server's
 * memory, and an empty list (not a throw) while that server is not up.
 */
import type { IScopedLogger, RecentWebrtcConnectFailure } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { StreamBrokerManager } from '../stream-broker/stream-broker-manager.js'

function makeLogger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

interface Seams {
  webrtcServer: { listRecentConnectFailures: () => readonly RecentWebrtcConnectFailure[] } | null
}

describe('StreamBrokerManager.listRecentWebrtcConnectFailures', () => {
  it('returns what the WebRTC server remembers', async () => {
    const rows: readonly RecentWebrtcConnectFailure[] = [
      { cause: 'remote-no-turn', position: 'remote', deviceId: 5, at: 10 },
    ]
    const manager = new StreamBrokerManager(makeLogger())
    const seams: Seams = manager as unknown as Seams
    seams.webrtcServer = { listRecentConnectFailures: () => rows }
    expect(await manager.listRecentWebrtcConnectFailures()).toEqual(rows)
  })

  it('is empty while the WebRTC server is not up', async () => {
    const manager = new StreamBrokerManager(makeLogger())
    expect(await manager.listRecentWebrtcConnectFailures()).toEqual([])
  })
})
