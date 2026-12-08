/**
 * StreamBrokerManager.listRecentWebrtcConnectFailures — the cap read behind the
 * public MCP's remote-playback diagnosis. It answers from the WebRTC server's
 * memory, and throws while that server is not up (an empty list would read as all-clear).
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
    // Test seam: the WebRTC server is wired by the addon at boot; the real one needs sockets.
    // Same documented boundary as live-viewer-count-manager.spec.ts.
    const seams = manager as unknown as Seams
    seams.webrtcServer = { listRecentConnectFailures: () => rows }
    expect(await manager.listRecentWebrtcConnectFailures()).toEqual(rows)
  })

  it('throws while the WebRTC server is not up, never an empty all-clear', async () => {
    const manager = new StreamBrokerManager(makeLogger())
    await expect(manager.listRecentWebrtcConnectFailures()).rejects.toThrow(/not running/)
  })
})
