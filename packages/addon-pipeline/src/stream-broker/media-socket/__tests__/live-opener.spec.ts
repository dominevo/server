/** What a live `open` asks of the broker, in which order, and what the page is told (planning#1368). */
import type { ProfileSlot } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import type { LiveOpenRequest } from '../../media-session/index.js'
import { UNUSED_SOURCE_RELEASE_MS } from '../limits.js'
import { createLiveOpener, type MediaLiveSources } from '../live-opener.js'

const slot = (profile: ProfileSlot['profile'], source: string | null): ProfileSlot => ({
  deviceId: 7,
  profile,
  sourceCamStreamId: source,
  brokerId: `7/${profile}`,
  status: 'streaming',
})

const request = (
  profile: LiveOpenRequest['profile'] = 'low',
  intent: 'play' | 'glance' = 'play',
): LiveOpenRequest => ({
  t: 'open',
  stream: 1,
  camera: 7,
  start: { kind: 'live', intent },
  profile,
  accept: { yes: [], no: [] },
  audio: false,
  talk: false,
})

function rig(over: Partial<MediaLiveSources> = {}) {
  const attach = vi.fn()
  const sources: MediaLiveSources = {
    slots: vi.fn(async () => [slot('high', 'main'), slot('mid', null), slot('low', 'sub')]),
    admit: vi.fn<MediaLiveSources['admit']>(async () => ({ admit: true })),
    broker: vi.fn(async () => ({ attachFromCurrentGop: attach })),
    releaseUnused: vi.fn(async () => {}),
    ...over,
  }
  const opener = createLiveOpener({
    sources,
    logger: specLogger(),
    attribution: { kind: 'ws-live' },
  })
  return { sources, opener, attach }
}

const signal = new AbortController().signal
const waking = (): void => {}

afterEach(() => {
  vi.useRealTimers()
})

describe('the live opener', () => {
  it('opens the quality asked, and names those there are', async () => {
    const { opener, sources } = rig()
    const opening = await opener.open(request('high'), waking, signal)
    expect(opening).toMatchObject({
      ok: true,
      opened: { served: 'high', profiles: ['high', 'low'], codecPath: 'as-is' },
    })
    expect(sources.broker).toHaveBeenCalledWith(7, 'main')
    expect(sources.releaseUnused).not.toHaveBeenCalled()
  })

  it('only a person who asks to play wakes a camera', async () => {
    const { opener, sources } = rig()
    await opener.open(request('low', 'glance'), waking, signal)
    await opener.open(request('low', 'play'), waking, signal)
    expect(vi.mocked(sources.admit).mock.calls.map(([input]) => input.liveIntent)).toEqual([
      false,
      true,
    ])
  })

  it.each([
    ['source-unavailable', { reason: 'source-unavailable', fallback: false }],
    ['battery-asleep', { reason: 'battery-asleep', fallback: false, wakeable: true }],
    ['battery-unavailable', { reason: 'battery-unavailable', fallback: false }],
    ['no-source', { reason: 'source-unavailable', fallback: false }],
  ] as const)('a camera refused as %s: no broker is made', async (reason, refusal) => {
    const { opener, sources } = rig({ admit: async () => ({ admit: false, reason, detail: 'x' }) })
    expect(await opener.open(request(), waking, signal)).toEqual({ ok: false, refusal })
    expect(sources.broker).not.toHaveBeenCalled()
  })

  it('a camera without a stream, and a quality left to the hub', async () => {
    const { opener, sources } = rig({ slots: async () => [slot('low', null)] })
    expect(await opener.open(request(), waking, signal)).toMatchObject({
      refusal: { reason: 'source-unavailable', fallback: true },
    })
    expect(await opener.open(request('auto'), waking, signal)).toMatchObject({
      refusal: { reason: 'command-unsupported', fallback: true },
    })
    expect(sources.admit).not.toHaveBeenCalled()
  })

  it('stops where it is when nobody waits any more', async () => {
    const abort = new AbortController()
    const { opener, sources } = rig({
      admit: async () => {
        abort.abort()
        return { admit: true }
      },
    })
    expect((await opener.open(request(), waking, abort.signal)).ok).toBe(false)
    expect(sources.broker).not.toHaveBeenCalled()
  })

  it('lets a prepared source go when nobody attached: after a refusal, an error, or on release', async () => {
    vi.useFakeTimers()
    const { opener, sources } = rig()
    const opening = await opener.open(request(), waking, signal)
    vi.mocked(sources.broker).mockResolvedValueOnce(null)
    await opener.open(request(), waking, signal)
    vi.mocked(sources.broker).mockRejectedValueOnce(new Error('no node'))
    await expect(opener.open(request(), waking, signal)).rejects.toThrow('no node')
    await vi.advanceTimersByTimeAsync(UNUSED_SOURCE_RELEASE_MS)
    expect(sources.releaseUnused).toHaveBeenCalledTimes(2)
    if (opening.ok) opening.release()
    await vi.advanceTimersByTimeAsync(UNUSED_SOURCE_RELEASE_MS)
    expect(sources.releaseUnused).toHaveBeenCalledTimes(3)
    expect(sources.releaseUnused).toHaveBeenLastCalledWith(7, 'sub')
  })

  it('lets the source go when the attach throws', async () => {
    vi.useFakeTimers()
    const { opener, sources, attach } = rig()
    attach.mockImplementation(() => {
      throw new Error('broken')
    })
    const opening = await opener.open(request(), waking, signal)
    if (!opening.ok) throw new Error('refused')
    const none = (): void => {}
    expect(() => opening.attach({ onStart: none, onUnit: none })).toThrow('broken')
    await vi.advanceTimersByTimeAsync(UNUSED_SOURCE_RELEASE_MS)
    expect(sources.releaseUnused).toHaveBeenCalledTimes(1)
  })
})
