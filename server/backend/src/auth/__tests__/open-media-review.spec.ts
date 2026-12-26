/**
 * An open media session is judged again while it plays (planning#1644).
 *
 * Disarm: `stillWithin` returning true -> "closes"; no `track` in the WebRTC wrapper -> the last
 * describe; `prune` doing nothing -> "forgets"; no `warn` in `track` -> "says which".
 */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import {
  type CapCaller,
  type InferProvider,
  type UserScope,
  webrtcSessionCapability,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { wrapWebrtcSessionProviderWithRelay } from '../../api/trpc/trpc.router.js'
import { createPersonReach } from '../open-media-reach.js'
import { getOpenMediaReview, OpenMediaReview, OPEN_MEDIA_MAX } from '../open-media-review.js'

const A = 31
const B = 32
const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
}
const logger = { info: vi.fn(), warn: vi.fn() }
const grants = (...ids: readonly number[]): readonly UserScope[] => [
  { type: 'grants', items: ids.map((deviceId) => ({ kind: 'device', deviceId })) },
]

function directory() {
  const user = {
    id: 'ann',
    username: 'ann',
    isAdmin: false,
    disabled: false,
    scopes: grants(A, B),
  }
  const world = { users: [user], fleet: [{ id: A }, { id: B }], fails: false }
  const reachOf = createPersonReach({
    users: () => ({
      listUsers: async () => {
        if (world.fails) throw new Error('directory busy')
        return world.users
      },
    }),
    fleet: () => world.fleet,
    lookup,
  })
  return { user, world, reachOf }
}

const playing = async () => false

function opened(caller: CapCaller) {
  const review = new OpenMediaReview()
  const close = vi.fn(async () => {})
  review.track({ deviceId: A, mediaSessionId: 'm-1', caller, close, ended: playing })
  return { review, close }
}
const ANN: CapCaller = { userId: 'ann', isAdmin: false, viewableDevices: [A, B] }

beforeEach(async () => {
  await installPolicy()
})
afterEach(() => {
  removePolicy()
  vi.clearAllMocks()
})

describe('an open media session follows the grants of its person', () => {
  it('stays while they view the same cameras, closes when one is withdrawn', async () => {
    const { user, world, reachOf } = directory()
    const { review, close } = opened(ANN)
    expect(await review.review(reachOf, logger)).toBe(0)
    world.users = [{ ...user, scopes: grants(A) }]
    expect(await review.review(reachOf, logger)).toBe(1)
    expect(close).toHaveBeenCalledTimes(1)
    expect(logger.info).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: A } }),
    )
    expect(await review.review(reachOf, logger)).toBe(0)
  })

  it('closes for a person who is disabled, removed, or no longer an administrator', async () => {
    const { user, world, reachOf } = directory()
    for (const users of [[{ ...user, disabled: true }], []]) {
      world.users = users
      expect(await opened(ANN).review.review(reachOf, logger)).toBe(1)
    }
    world.users = [user]
    const admin = opened({ userId: 'ann', isAdmin: true })
    expect(await admin.review.review(reachOf, logger)).toBe(1)
  })

  it('stays when the answer could not be read, or the camera itself was removed', async () => {
    const { user, world, reachOf } = directory()
    const { review, close } = opened(ANN)
    world.users = [{ ...user, scopes: grants(A) }]
    world.fails = true
    expect(await review.review(reachOf, logger)).toBe(0)
    world.fails = false
    world.fleet = []
    expect(await review.review(reachOf, logger)).toBe(0)
    world.fleet = [{ id: A }]
    expect(await review.review(reachOf, logger)).toBe(0)
    expect(close).not.toHaveBeenCalled()
  })

  it('closes at the next review a session its node could not close, then forgets it', async () => {
    const { user, world, reachOf } = directory()
    const { review, close } = opened(ANN)
    world.users = [{ ...user, scopes: grants(A) }]
    close.mockRejectedValueOnce(new Error('node offline'))
    expect(await review.review(reachOf, logger)).toBe(0)
    expect(review.size).toBe(1)
    expect(await review.review(reachOf, logger)).toBe(1)
    expect(review.size).toBe(0)
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('closes on every node at once, and a close in flight is not asked twice', async () => {
    const { user, world, reachOf } = directory()
    const { review, close: slow } = opened(ANN)
    let answer = (): void => {}
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    slow.mockImplementation(() => answered)
    const other = vi.fn(async () => {})
    const media = { deviceId: A, mediaSessionId: 'm-2', caller: ANN, ended: playing }
    review.track({ ...media, close: other })
    world.users = [{ ...user, scopes: grants(A) }]
    const first = review.review(reachOf, logger)
    await vi.waitFor(() => expect(other).toHaveBeenCalledTimes(1))
    expect(await review.review(reachOf, logger)).toBe(0)
    expect(slow).toHaveBeenCalledTimes(1)
    expect(review.size).toBe(1)
    answer()
    expect(await first).toBe(2)
    expect(review.size).toBe(0)
  })

  it('forgets the sessions that ended by themselves, keeps one whose node does not answer', async () => {
    const review = new OpenMediaReview()
    const answers = {
      over: async () => true,
      playing,
      silent: async () => {
        throw new Error('node offline')
      },
    }
    for (const [mediaSessionId, ended] of Object.entries(answers)) {
      review.track({ deviceId: A, mediaSessionId, caller: ANN, close: async () => {}, ended })
    }
    await review.prune()
    expect(review.size).toBe(2)
    review.forget('over')
    expect(review.size).toBe(2)
  })

  it('keeps a session offered again while its node was asked', async () => {
    const review = new OpenMediaReview()
    const media = { deviceId: A, mediaSessionId: 'm-1', caller: ANN, close: async () => {} }
    review.track({
      ...media,
      ended: async () => {
        review.track({ ...media, ended: playing })
        return true
      },
    })
    await review.prune()
    expect(review.size).toBe(1)
  })

  it('remembers a bounded number of sessions, and says which it no longer follows', () => {
    const review = new OpenMediaReview()
    review.setLogger(logger)
    for (let i = 0; i <= OPEN_MEDIA_MAX; i++) {
      review.track({
        deviceId: A,
        mediaSessionId: `m-${i}`,
        caller: ANN,
        close: async () => {},
        ended: playing,
      })
    }
    expect(review.size).toBe(OPEN_MEDIA_MAX)
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        tags: { deviceId: A },
        meta: { mediaSessionId: 'm-0', userId: 'ann' },
      }),
    )
  })
})

describe('which sessions the WebRTC wrapper hands over', () => {
  function provider(): InferProvider<typeof webrtcSessionCapability> {
    const mock = vi.fn()
    return {
      createSession: vi.fn().mockResolvedValue({ sessionId: 'media-1', sdpOffer: 'o' }),
      handleOffer: vi.fn().mockResolvedValue({ sessionId: 'media-2', sdpAnswer: 'a' }),
      closeSession: vi.fn().mockResolvedValue(undefined),
      listStreams: mock,
      handleAnswer: mock,
      addIceCandidate: mock,
      getIceCandidates: mock,
      hasAdaptiveBitrate: mock,
      getSessionState: mock,
      getSessionDebug: mock,
      applyDownlinkProbe: mock,
    }
  }
  const ctxOf = (kind: { interactive?: boolean; userDelegated?: boolean }): TrpcContext => ({
    user: {
      id: 'ann',
      username: 'ann',
      isAdmin: false,
      permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
      isApiKey: false,
      ...kind,
    },
  })

  it('a login session and a token; not an account link, not the system', async () => {
    const { reachOf, world } = directory()
    world.users = []
    for (const [kind, followed] of [
      [{ interactive: true, userDelegated: true }, true],
      [{ interactive: false, userDelegated: false }, true],
      [{ interactive: false, userDelegated: true }, false],
      [{}, false],
    ] as const) {
      const p = provider()
      const wrapped = wrapWebrtcSessionProviderWithRelay(p, ctxOf(kind))
      await wrapped.createSession({ deviceId: A, target: { kind: 'adaptive' }, caller: ANN })
      await wrapped.handleOffer({ deviceId: A, sdpOffer: 'x', caller: ANN })
      expect(await getOpenMediaReview().review(reachOf, logger)).toBe(followed ? 2 : 0)
      expect(p.closeSession).toHaveBeenCalledTimes(followed ? 2 : 0)
    }
  })

  it('a session the client closed is forgotten', async () => {
    const wrapped = wrapWebrtcSessionProviderWithRelay(provider(), ctxOf({ interactive: true }))
    await wrapped.createSession({ deviceId: A, target: { kind: 'adaptive' }, caller: ANN })
    await wrapped.closeSession({ deviceId: A, sessionId: 'media-1' })
    expect(getOpenMediaReview().size).toBe(0)
  })

  it('a session its broker could not close is still followed; one it says is over is not', async () => {
    const p = provider()
    const wrapped = wrapWebrtcSessionProviderWithRelay(p, ctxOf({ interactive: true }))
    await wrapped.createSession({ deviceId: A, target: { kind: 'adaptive' }, caller: ANN })
    vi.mocked(p.closeSession).mockRejectedValueOnce(new Error('broker busy'))
    await expect(wrapped.closeSession({ deviceId: A, sessionId: 'media-1' })).rejects.toThrow()
    vi.mocked(p.getSessionState).mockResolvedValue({ pendingRenegotiation: null, alive: true })
    await getOpenMediaReview().prune()
    expect(getOpenMediaReview().size).toBe(1)
    vi.mocked(p.getSessionState).mockResolvedValue({ pendingRenegotiation: null, alive: false })
    await getOpenMediaReview().prune()
    expect(getOpenMediaReview().size).toBe(0)
  })
})
