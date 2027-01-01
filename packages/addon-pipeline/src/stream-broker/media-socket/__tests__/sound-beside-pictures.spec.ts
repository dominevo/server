/**
 * The sound of a camera on a second connection of the same page, beside the stream with its pictures
 * on the first (planning#1368): what the two share on the hub, that the clocks of their runs name the
 * same moment for the same frame, and what the limit of a person does to the second connection.
 */
import { type PageMessage, SOUND_CONNECTION_QUERY } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SoundFrame } from '../../camera-sound/sound-frame.js'
import { openLive } from '../../media-session/__tests__/fixtures/session-rig.js'
import { configOf, SOUND_FRAME_MS } from '../../media-session/__tests__/fixtures/synthetic-sound.js'
import { type MediaClient, SocketRig } from './fixtures/socket-rig.js'

const CAMERA = 101

type Open = Extract<PageMessage, { t: 'open' }>
const withPictures: Open = { ...openLive(1, CAMERA), audio: true }
const FOR_SOUND = { query: `${SOUND_CONNECTION_QUERY}=1` }
const withoutPictures: Open = { ...openLive(1, CAMERA), audio: true, pictures: false }

const frame = (heardAtMs: number, number: number): SoundFrame => ({
  data: new Uint8Array(250).fill(number & 0xff),
  config: configOf(16_000),
  heardAtMs,
  durationMs: SOUND_FRAME_MS,
})

const framesOf = (client: MediaClient) =>
  client.page.sound(1).filter(({ header }) => header.kind === 'audio-frame')

/** When the frames of a client were heard, by the clock its run was opened with. */
const momentsOf = (client: MediaClient): ReadonlyMap<number, number> => {
  const [run] = client.page.said('run')
  if (run === undefined) throw new Error('no run')
  return new Map(
    framesOf(client).map(({ header, payload }) => [
      payload[0] ?? -1,
      run.atMs + (header.timeMs - run.ptsBase),
    ]),
  )
}

describe('the sound of a camera on a second connection of the page', () => {
  let rig: SocketRig
  let heardAt = 0

  beforeEach(async () => {
    heardAt = 0
    rig = await new SocketRig('web-socket').start()
    rig.sounds.available.add('low')
  })
  afterEach(async () => {
    await rig.stop()
    vi.useRealTimers()
  })

  const watching = async (): Promise<MediaClient> => {
    const client = await rig.dial()
    client.page.say(withPictures)
    await vi.waitFor(() => expect(client.page.units(1).length).toBeGreaterThan(0))
    await vi.waitFor(() => expect(rig.sounds.listeners.size).toBe(1))
    return client
  }

  const hears = async (clients: readonly MediaClient[], count: number): Promise<void> => {
    const before = clients.map((client) => framesOf(client).length)
    for (let n = 0; n < count; n += 1) {
      heardAt = Math.max(heardAt + SOUND_FRAME_MS, performance.now())
      rig.sounds.gives(frame(heardAt, n + 1))
    }
    await vi.waitFor(() => {
      clients.forEach((client, at) =>
        expect(framesOf(client).length).toBeGreaterThanOrEqual((before[at] ?? 0) + count),
      )
    })
  }

  it('is of the camera session of the pictures, and names the same moment for the same frame', async () => {
    const pictures = await watching()
    const sound = await rig.dial()
    sound.page.say(withoutPictures)
    await vi.waitFor(() => expect(sound.page.said('opened')).toHaveLength(1))
    await vi.waitFor(() => expect(rig.sounds.listeners.size).toBe(2))
    // One camera is dialled, and both listen to the sound of the stream that is shown.
    expect(rig.cameras).toHaveLength(1)
    expect(rig.sounds.streams).toEqual(['low', 'low'])
    await hears([pictures, sound], 5)
    const beside = momentsOf(pictures)
    const apart = momentsOf(sound)
    const both = [...apart.keys()].filter((mark) => beside.has(mark))
    expect(both.length).toBeGreaterThanOrEqual(5)
    for (const mark of both) {
      expect(Math.abs((apart.get(mark) ?? 0) - (beside.get(mark) ?? 0))).toBeLessThanOrEqual(3)
    }
    // The second stream closes: the pictures keep their camera and their sound.
    sound.page.say({ t: 'close', stream: 1 })
    await vi.waitFor(() => expect(rig.sounds.listeners.size).toBe(1))
    await hears([pictures], 2)
    expect(pictures.closed).toBeNull()
  })

  it('is placed by the clock the stream with the pictures says, where that stream has it', async () => {
    const pictures = await watching()
    const sound = await rig.dial(FOR_SOUND)
    sound.page.say(withoutPictures)
    await vi.waitFor(() => expect(rig.sounds.listeners.size).toBe(2))
    await hears([pictures, sound], 5)
    const [clock] = pictures.page.said('clock')
    const [own] = sound.page.said('run')
    if (clock === undefined || own === undefined) throw new Error('no clock')
    const beside = new Map(framesOf(pictures).map(({ header, payload }) => [payload[0], header]))
    const both = framesOf(sound).filter(({ payload }) => beside.has(payload[0]))
    expect(both.length).toBeGreaterThanOrEqual(5)
    for (const { header, payload } of both) {
      const heardAt = own.atMs + (header.timeMs - own.ptsBase)
      const placed = clock.timeMs + (heardAt - clock.atMs)
      expect(Math.abs(placed - (beside.get(payload[0])?.timeMs ?? 0))).toBeLessThanOrEqual(3)
    }
  })

  it('without the word it counts as any connection of the person: refused at the limit', async () => {
    rig.settings = { ...rig.settings, connectionsPerPerson: 1 }
    const pictures = await watching()
    expect(await rig.refused()).toEqual({ status: 429, body: '{"reason":"busy"}' })
    expect(pictures.closed).toBeNull()
    await hears([pictures], 3)
    expect(rig.sounds.listeners.size).toBe(1)
  })

  it('made for sound alone it has a place of its own: one beside each connection with pictures', async () => {
    rig.settings = { ...rig.settings, connectionsPerPerson: 2 }
    // None before there is a connection with pictures of theirs.
    expect(await rig.refused(FOR_SOUND)).toEqual({ status: 429, body: '{"reason":"busy"}' })
    const first = await watching()
    const sound = await rig.dial(FOR_SOUND)
    // One connection with pictures, one for sound: a second for sound is refused...
    expect(await rig.refused(FOR_SOUND)).toEqual({ status: 429, body: '{"reason":"busy"}' })
    // ...and the second with pictures still has its place, whatever is open for sound.
    const second = await rig.dial()
    expect(await rig.refused()).toEqual({ status: 429, body: '{"reason":"busy"}' })
    const other = await rig.dial(FOR_SOUND)
    expect(await rig.refused(FOR_SOUND)).toEqual({ status: 429, body: '{"reason":"busy"}' })
    for (const client of [first, sound, second, other]) expect(client.closed).toBeNull()
  })

  it('made for sound alone it opens no pictures, and sound without them', async () => {
    await watching()
    const sound = await rig.dial(FOR_SOUND)
    sound.page.say({ ...withPictures, stream: 2 })
    await vi.waitFor(() =>
      expect(sound.page.said('refused')).toMatchObject([
        { stream: 2, command: 'open', reason: 'command-unsupported' },
      ]),
    )
    sound.page.say(withoutPictures)
    await vi.waitFor(() => expect(sound.page.said('opened')).toHaveLength(1))
    expect(rig.cameras).toHaveLength(1)
  })

  it('made for sound alone its stream takes no second of the places of a camera', async () => {
    rig.settings = { ...rig.settings, streamsPerCamera: 1 }
    await watching()
    const sound = await rig.dial(FOR_SOUND)
    sound.page.say(withoutPictures)
    await vi.waitFor(() => expect(sound.page.said('opened')).toHaveLength(1))
    // The sound on its own connections is bounded as a camera is, apart: no second one of them.
    sound.page.say({ ...withoutPictures, stream: 2 })
    await vi.waitFor(() =>
      expect(sound.page.said('refused')).toMatchObject([{ stream: 2, reason: 'busy' }]),
    )
    // And the place of the pictures is still the only one of its kind.
    const other = await rig.dial()
    other.open(1, CAMERA)
    await vi.waitFor(() => expect(other.page.said('refused')).toMatchObject([{ reason: 'busy' }]))
  })

  it('is one watcher of the camera with its pictures, and one where it is all there is', async () => {
    const pictures = await watching()
    const sound = await rig.dial(FOR_SOUND)
    sound.page.say(withoutPictures)
    await vi.waitFor(() => expect(rig.sounds.listeners.size).toBe(2))
    expect(rig.watching(CAMERA)).toBe(1)
    // The picture is shown elsewhere and closed here: somebody still listens.
    pictures.page.say({ t: 'close', stream: 1 })
    await vi.waitFor(() => expect(rig.sounds.listeners.size).toBe(1))
    expect(rig.watching(CAMERA)).toBe(1)
    sound.page.say({ t: 'close', stream: 1 })
    await vi.waitFor(() => expect(rig.watching(CAMERA)).toBe(0))
  })
})
