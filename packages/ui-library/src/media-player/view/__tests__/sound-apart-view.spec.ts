/** A whole view whose sound has a connection of its own: what it asks of the hub, and when. */
import type { MediaFeature } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { accepts, delivers, flush, type Open, rig, type RigOptions, served } from './view-rig'

const FEATURES: readonly MediaFeature[] = ['sound', 'recorded', 'talk', 'sound-only']

/** A camera with sound: a stream with pictures, or one without. */
const onOpen = (open: Open, socket: FakeSocket): void => {
  const { stream } = open
  if (open.pictures !== false) {
    accepts(open, socket, { audio: true, recorded: true })
    return delivers(socket, stream)
  }
  socket.say(served(stream, { served: null, audio: true }))
  socket.say({ t: 'run', stream, run: 1, source: 'live', atMs: 1_000, rate: 1, ptsBase: 0 })
}

const view = (options: RigOptions = {}) =>
  rig({ isMuted: false, features: () => FEATURES, onOpen, ...options })

const withoutPictures = (made: ReturnType<typeof rig>): readonly Open[] =>
  made.opens().filter((open) => open.pictures === false)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a view whose sound was seen to arrive late', () => {
  it('asks for its sound on a second connection, from the stream of the camera it shows', async () => {
    const made = view()
    made.session.start()
    await made.drawn()
    expect(made.hub.sockets).toHaveLength(1)
    expect(made.opens()[0]).toMatchObject({ audio: true })
    made.link.sound.weakSeen()
    await flush()
    expect(made.hub.sockets).toHaveLength(2)
    expect(withoutPictures(made)).toHaveLength(1)
    expect(made.hub.sockets[1]?.said('open')[0]).toMatchObject({
      camera: 615,
      pictures: false,
      audio: true,
      profile: 'low',
      start: { kind: 'live', intent: 'glance' },
    })
    // Its pictures stay where they are, with their sound until the other stream delivers.
    expect(made.hub.sockets[0]?.said('setAudio')).toEqual([])
    expect(made.hub.sockets[0]?.said('close')).toEqual([])
  })

  it('asks for none while it is muted, and for none on a hub without such streams', async () => {
    const muted = view({ isMuted: true })
    muted.session.start()
    await muted.drawn()
    muted.link.sound.weakSeen()
    await flush()
    expect(muted.hub.sockets).toHaveLength(1)
    muted.session.setMuted(false)
    await flush()
    expect(muted.hub.sockets).toHaveLength(2)

    const older = view({ features: () => ['sound', 'recorded'] })
    older.session.start()
    await older.drawn()
    older.link.sound.weakSeen()
    await flush()
    expect(older.hub.sockets).toHaveLength(1)
  })

  it('shares the second connection with the other views of the page', async () => {
    const made = view()
    made.session.start()
    const other = made.make(616)
    other.start()
    await made.drawn()
    made.link.sound.weakSeen()
    await flush()
    expect(made.hub.sockets).toHaveLength(2)
    expect(withoutPictures(made).map(({ camera }) => camera)).toEqual([615, 616])
  })

  it('gives its second stream up when it is closed, and when it leaves the live picture', async () => {
    const made = view()
    made.session.start()
    await made.drawn()
    made.link.sound.weakSeen()
    await flush()
    const [, forSound] = made.hub.sockets
    made.session.timeline.seek(Date.UTC(2027, 0, 1, 12))
    await flush()
    expect(forSound?.said('close')).toHaveLength(1)
    made.session.close()
    await flush()
    expect(forSound?.said('open')).toHaveLength(1)
  })
})
