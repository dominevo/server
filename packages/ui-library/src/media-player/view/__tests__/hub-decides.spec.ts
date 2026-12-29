/** "Automatic" on a hub that decides the quality itself (D1316). */
import type { HubMessage, MediaFeature, MediaViewSize } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VIEW_STEADY_MS } from '../quality-choice'
import { accepts, delivers, flush, type Rig, rig, type RigOptions } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const FULL: MediaViewSize = { width: 393, height: 221 }
const TILE: MediaViewSize = { width: 180, height: 101 }

const profiles = (view: Rig): readonly string[] => view.opens().map(({ profile }) => profile)
const decides = (more: RigOptions = {}): Rig =>
  rig({ quality: 'auto', mbps: 60, features: () => ['auto'], ...more })
const lastServed = (view: Rig): unknown => view.events.served.mock.lastCall?.[0]
const started = async (view: Rig): Promise<Rig> => {
  view.session.start()
  await view.drawn()
  return view
}
type ProfileMessage = Extract<HubMessage, { t: 'profile' }>
const profile = (more: Partial<ProfileMessage>): ProfileMessage => ({
  t: 'profile',
  stream: 1,
  served: 'low',
  codecPath: 'as-is',
  reduced: null,
  ...more,
})

describe('a hub that decides', () => {
  it('is asked for "auto" with the size of the view, and nothing is measured here', async () => {
    const view = await started(decides({ viewSize: () => FULL }))
    expect(view.opens()).toEqual([expect.objectContaining({ profile: 'auto', view: FULL })])
    await flush(5_000)
    expect(view.measureLink).not.toHaveBeenCalled()
    expect(view.events.climbed).not.toHaveBeenCalled()
    expect(lastServed(view)).toMatchObject({ served: 'low', auto: { step: 'low', why: 'start' } })
  })

  it('is asked without a size while the view has none', async () => {
    const view = await started(decides({ viewSize: () => null }))
    expect(view.opens()[0]).toMatchObject({ profile: 'auto' })
    expect(view.opens()[0]).not.toHaveProperty('view')
  })

  it('is asked for a fixed quality as before, without a size', async () => {
    const view = await started(decides({ quality: 'high' }))
    expect(profiles(view)).toEqual(['high'])
    expect(view.opens()[0]).not.toHaveProperty('view')
  })

  it('is told what the device says of a codec, once, and without a new stream', async () => {
    const view = await started(decides({ canPlay: (mime) => mime.includes('avc1') }))
    const asks = (codec: string): ProfileMessage =>
      profile({ auto: { step: 'low', why: 'codec-unasked', codec } })
    view.hub.last().say(asks('hvc1.1.6.L153.90'))
    view.hub.last().say(asks('hvc1.1.6.L153.90'))
    view.hub.last().say(asks('avc1.640033'))
    await flush()
    expect(view.hub.last().said('accept')).toEqual([
      { t: 'accept', stream: 1, yes: [], no: ['hvc1.1.6.L153.90'] },
      { t: 'accept', stream: 1, yes: ['avc1.640033'], no: [] },
    ])
    expect(view.opens()).toHaveLength(1)
  })

  it('is told also when the question comes with the answer to the open', async () => {
    const view = decides({
      onOpen: (open, socket) => {
        accepts(open, socket, { auto: { step: 'low', why: 'codec-unasked', codec: 'avc1.640033' } })
        delivers(socket, open.stream)
      },
    })
    await started(view)
    expect(view.hub.last().said('accept')).toHaveLength(1)
  })

  it('has its word passed on: a slow link, a busy hub, and that it is over', async () => {
    const view = await started(decides())
    const says = (more: Partial<ProfileMessage>): void => view.hub.last().say(profile(more))
    says({ reduced: 'link-slow', auto: { step: 'smallest', why: 'link-behind' } })
    expect(lastServed(view)).toMatchObject({ reduced: 'link-slow', auto: { step: 'smallest' } })
    says({ auto: { step: 'low', why: 'detection-busy' } })
    expect(lastServed(view)).toMatchObject({ reduced: null, auto: { why: 'detection-busy' } })
    says({ served: 'high' })
    expect(lastServed(view)).toMatchObject({ served: 'high', reduced: null, auto: null })
    expect(profiles(view)).toEqual(['auto'])
  })

  it('is not second-guessed when the picture stands still for a moment', async () => {
    const view = await started(decides())
    await flush(1_500)
    expect(profiles(view)).toEqual(['auto'])
    expect(view.events.climbed).not.toHaveBeenCalled()
  })

  it('is asked beside the picture when a person goes to "Automatic", and back', async () => {
    const view = await started(decides({ quality: 'high' }))
    view.session.setQuality('auto')
    await flush()
    expect(view.openStreams()).toEqual([1, 2])
    await view.drawn()
    expect(view.openStreams()).toEqual([2])
    view.session.setQuality('mid')
    await flush()
    await view.drawn()
    expect(profiles(view)).toEqual(['high', 'auto', 'mid'])
    expect(view.measureLink).not.toHaveBeenCalled()
  })

  it('is asked for "auto" again where the chosen quality was refused', async () => {
    const view = decides({
      onOpen: (open, socket) => {
        if (open.profile !== 'auto') {
          const refusal = { command: 'open', reason: 'codec-unsupported', fallback: false } as const
          return socket.say({ t: 'refused', stream: open.stream, ...refusal })
        }
        accepts(open, socket)
        delivers(socket, open.stream)
      },
    })
    await started(view)
    view.session.setQuality('high')
    await flush()
    view.hub.last().drop(1006)
    await flush(1_000)
    expect(profiles(view)).toEqual(['auto', 'high', 'auto'])
  })
})

describe('the size of the view', () => {
  const sized = async (first: MediaViewSize) => {
    let size = first
    const view = await started(decides({ viewSize: () => size }))
    const becomes = async (next: MediaViewSize, forMs = VIEW_STEADY_MS): Promise<void> => {
      size = next
      view.session.resized()
      await flush(forMs)
    }
    return { view, becomes }
  }

  it('is told again when a tile becomes a large view, once it is steady', async () => {
    const { view, becomes } = await sized(TILE)
    await becomes(FULL, VIEW_STEADY_MS / 2)
    await becomes(FULL, VIEW_STEADY_MS / 2)
    expect(view.opens()).toHaveLength(1)
    await becomes(FULL)
    expect(view.openStreams()).toEqual([1, 2])
    expect(view.opens().at(-1)).toMatchObject({ profile: 'auto', view: FULL })
    // Nobody asked for that: it wakes no camera.
    expect(view.opens().at(-1)?.start).toEqual({ kind: 'live', intent: 'glance' })
    await view.drawn()
    expect(view.openStreams()).toEqual([2])
  })

  it('is not told where the hub would do the same', async () => {
    const { view, becomes } = await sized(FULL)
    await becomes({ width: 852, height: 480 })
    await becomes({ width: 241, height: 136 })
    expect(view.opens()).toHaveLength(1)
  })

  it('is told after the first picture when it changed before that', async () => {
    let size = TILE
    const view = decides({ viewSize: () => size })
    view.session.start()
    await flush()
    size = FULL
    view.session.resized()
    await flush(VIEW_STEADY_MS)
    expect(view.opens()).toHaveLength(1)
    await view.drawn()
    expect(view.opens()).toHaveLength(2)
  })

  it('is no matter of a fixed quality, or of a hub that does not decide', async () => {
    for (const options of [{ quality: 'low' }, { features: () => [], mbps: 1 }] as const) {
      let size = TILE
      const view = await started(decides({ ...options, viewSize: () => size }))
      size = FULL
      view.session.resized()
      await flush(VIEW_STEADY_MS)
      expect(view.opens()).toHaveLength(1)
    }
  })
})

describe('a hub that changes under the view', () => {
  const swapped = async (first: readonly MediaFeature[], then: readonly MediaFeature[]) => {
    let features = first
    const view = await started(decides({ features: () => features }))
    // The climb of an older hub.
    await view.drawn()
    features = then
    view.hub.last().drop(1006)
    await flush()
    await view.drawn()
    return view
  }

  it('is asked for "auto" once it can, and climbs itself from then on', async () => {
    const view = await swapped([], ['auto'])
    expect(profiles(view)).toEqual(['low', 'high', 'auto'])
    await flush(1_500)
    expect(profiles(view)).toEqual(['low', 'high', 'auto'])
  })

  it('is not asked for it any more when it cannot', async () => {
    const view = await swapped(['auto'], [])
    expect(profiles(view)).toEqual(['auto', 'low', 'high'])
    expect(view.measureLink).toHaveBeenCalledTimes(1)
  })
})
