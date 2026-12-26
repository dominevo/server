/**
 * A stateless live-view token (planning#1439) may probe the downlink only of a media session it
 * opened itself — never another viewer's session on the same camera.
 *
 * Disarm: drop the `owns` check in `applyDownlinkProbe` (or the `record` in `hold`) and the
 * "refuses" case goes red; a session-bearing principal is unaffected either way.
 */
import type { InferProvider } from '@dominevo/types'
import { webrtcSessionCapability } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { TrpcContext } from '../trpc.context.js'
import { wrapWebrtcSessionProviderWithRelay } from '../trpc.router.js'

type WebrtcSessionProvider = InferProvider<typeof webrtcSessionCapability>

function provider(): WebrtcSessionProvider {
  const mock = vi.fn()
  return {
    createSession: vi.fn().mockResolvedValue({ sessionId: 'media-own', sdpOffer: 'o' }),
    handleOffer: mock,
    closeSession: mock,
    listStreams: mock,
    handleAnswer: mock,
    addIceCandidate: mock,
    getIceCandidates: mock,
    hasAdaptiveBitrate: mock,
    getSessionState: mock,
    getSessionDebug: mock,
    applyDownlinkProbe: vi.fn().mockResolvedValue({ outcome: 'held', tier: null, reason: 'x' }),
  }
}

const ctxFor = (liveViewTokenId: string): TrpcContext => ({
  user: {
    id: 'u-1',
    username: 'live-view:12',
    isAdmin: false,
    permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
    isApiKey: false,
    liveViewTokenId,
  },
})

const CALLER = { userId: 'u-1', isAdmin: true } as const

describe('live-view token session scope', () => {
  it('probes the session it opened', async () => {
    const p = provider()
    const wrapped = wrapWebrtcSessionProviderWithRelay(p, ctxFor('lv-token-1'))
    await wrapped.createSession({ caller: CALLER, deviceId: 12, target: { kind: 'adaptive' } })
    await wrapped.applyDownlinkProbe({ deviceId: 12, sessionId: 'media-own', downlinkMbps: 5 })
    expect(p.applyDownlinkProbe).toHaveBeenCalledTimes(1)
  })

  it('refuses a session another viewer opened, and never reaches the provider', async () => {
    const p = provider()
    const wrapped = wrapWebrtcSessionProviderWithRelay(p, ctxFor('lv-token-2'))
    await expect(
      wrapped.applyDownlinkProbe({ deviceId: 12, sessionId: 'media-stranger', downlinkMbps: 5 }),
    ).rejects.toThrow('did not open that session')
    expect(p.applyDownlinkProbe).not.toHaveBeenCalled()
  })

  it('another token does not inherit the session', async () => {
    const p = provider()
    await wrapWebrtcSessionProviderWithRelay(p, ctxFor('lv-token-3')).createSession({
      caller: CALLER,
      deviceId: 12,
      target: { kind: 'adaptive' },
    })
    await expect(
      wrapWebrtcSessionProviderWithRelay(p, ctxFor('lv-token-4')).applyDownlinkProbe({
        deviceId: 12,
        sessionId: 'media-own',
        downlinkMbps: 5,
      }),
    ).rejects.toThrow('did not open that session')
  })
})
