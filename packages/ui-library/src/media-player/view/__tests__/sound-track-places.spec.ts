/** One track, whatever is on the screen: the camera, a recording, a clip, and the camera again. */
import type { PageMessage } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { FakeStudio } from '../../sink/__tests__/fake-studio'
import type { SoundTrackNews } from '../sound-track-news'
import { CLIP, ClipHub, type ClipRig, clipRig, NOON } from './clip-hub'
import { PICTURE_MS } from './recorded-rig'
import type { Open } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const FRAME_MS = 64

/** Sends the sound of each stream with its pictures, while it is asked for. */
class SoundOfHub {
  /** Asked for now. */
  private readonly on = new Set<number>()
  /** By stream and run: up to where it was sent. */
  private readonly sent = new Map<string, number>()

  opens({ stream, audio }: Open, socket: FakeSocket): void {
    if (audio) this.on.add(stream)
    socket.onPicture = (of, timeMs, run) => this.goesWith(socket, of, timeMs, run)
  }

  hears(message: PageMessage, socket: FakeSocket): void {
    if (message.t !== 'setAudio') return
    const { stream, on } = message
    if (on) this.on.add(stream)
    else this.on.delete(stream)
    socket.say({ t: 'audio', stream, on, reason: on ? null : 'not-asked' })
  }

  private goesWith(socket: FakeSocket, stream: number, timeMs: number, run: number): void {
    if (!this.on.has(stream)) return
    const key = `${String(stream)}/${String(run)}`
    if (!this.sent.has(key)) {
      socket.say({ t: 'audio', stream, on: true, reason: null })
      socket.soundConfig(stream, undefined, run)
    }
    let next = this.sent.get(key) ?? Math.ceil(timeMs / FRAME_MS)
    for (; next * FRAME_MS <= timeMs; next += 1) socket.sound(stream, next * FRAME_MS, run)
    this.sent.set(key, next)
  }
}

interface Places {
  readonly view: ClipRig
  readonly studio: FakeStudio
  readonly made: () => number
  readonly plays: (ms: number) => Promise<void>
}

/** The clip model plays by itself; of the camera the next picture is sent here. */
function places(): Places {
  const studio = new FakeStudio()
  const sound = new SoundOfHub()
  let contexts = 0
  let camera: { readonly open: Open; readonly socket: FakeSocket; nextMs: number } | null = null
  const hub = new ClipHub({ hasSound: true })
  const view = clipRig({
    clips: hub,
    makeSoundContext: () => {
      contexts += 1
      return studio
    },
    onOpen: (open, socket) => {
      sound.opens(open, socket)
      hub.opens(open, socket)
      // Of a recording seven pictures came with the run, of the camera three.
      const nextMs = (open.start.kind === 'recorded' ? 7 : 3) * PICTURE_MS
      camera = open.start.kind === 'clip' ? null : { open, socket, nextMs }
    },
    onCommand: (message, socket) => {
      sound.hears(message, socket)
      hub.hears(message, socket)
    },
  })
  const plays = async (ms: number): Promise<void> => {
    for (let passed = 0; passed < ms; passed += PICTURE_MS) {
      if (camera !== null) {
        camera.socket.picture(camera.open.stream, camera.nextMs)
        camera.nextMs += PICTURE_MS
      }
      studio.passes(PICTURE_MS)
      await view.plays(PICTURE_MS)
    }
  }
  return { view, studio, made: () => contexts, plays }
}

it('lives through a recording and a clip, and back to the live picture', async () => {
  const { view, studio, made, plays } = places()
  const { session } = view
  const news: SoundTrackNews[] = []
  session.start()
  await plays(500)
  const lent = session.askForSoundTrack((one) => void news.push(one))
  if (!lent.ok) throw new Error(lent.reason)
  const ways: readonly (readonly [string, () => void])[] = [
    ['live', () => undefined],
    ['clip', () => session.clip.open(CLIP)],
    ['recorded', () => session.timeline.seek(NOON)],
    ['clip', () => session.clip.open({ ...CLIP, offsetMs: 5_000 })],
    ['live', () => session.timeline.goLive()],
  ]
  for (const [kind, goes] of ways) {
    goes()
    await plays(2_500)
    expect(view.opens().at(-1)).toMatchObject({
      start: { kind },
      audio: kind !== 'live' || news.length > 2,
    })
    expect(studio.heardAt(studio.currentTime).length, kind).toBeGreaterThan(0)
    expect(news.at(-1), kind).toEqual({ kind: 'sounding' })
    expect(lent.track.readyState).toBe('live')
  }
  expect(view.opens()).toHaveLength(5)
  expect(view.openStreams()).toHaveLength(1)
  expect(made()).toBe(1)
  expect(news.every(({ kind }) => kind === 'sounding' || kind === 'silent')).toBe(true)
  lent.giveBack()
  expect(lent.track.readyState).toBe('ended')
  expect(studio.isConnected(lent.track)).toBe(false)
})
