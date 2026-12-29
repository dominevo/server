/**
 * An audio element that plays what is in its source, when it is allowed to, by the clock of the test.
 * As in a browser, `play()` is answered only once there is something to play, and a new source ends
 * the wait of the one before.
 */
import { FakeMediaSource } from './fake-media'

export interface FakeSpeaker {
  readonly audio: HTMLAudioElement
  /** So much time passes. @returns how far the playhead came, in ms. */
  readonly passes: (ms: number) => number
  readonly source: () => FakeMediaSource | null
  /** The mark of the frame at the playhead, and how far it is into it. */
  readonly hears: () => { readonly mark: number; readonly intoMs: number } | null
  /** The browser wants a touch before it plays. */
  needsTouch: boolean
  /** A clock that is not quite that of the picture. */
  speed: number
  /** From the first sound in a source to the first that comes out. `Infinity`: it never does. */
  startsAfterMs: number
  /** It starts only with so much to play. */
  startsWithMs: number
  readonly plays: () => number
  /** Media sources it was given. */
  readonly sources: () => number
}

interface Waiting {
  readonly resolve: () => void
  readonly reject: (error: DOMException) => void
}

export function fakeSpeaker(): FakeSpeaker {
  const audio = document.createElement('audio')
  let given: FakeMediaSource | null = null
  let playhead = 0
  let isPaused = true
  let plays = 0
  let sources = 0
  let startingMs = 0
  let waiting: readonly Waiting[] = []
  const aborts = (): void => {
    for (const { reject } of waiting) reject(new DOMException('a new load', 'AbortError'))
    waiting = []
  }
  const speaker: FakeSpeaker = {
    audio,
    needsTouch: false,
    speed: 1,
    startsAfterMs: 0,
    startsWithMs: 0,
    source: () => given,
    sources: () => sources,
    hears: () => {
      const atMs = playhead * 1000
      const found = given?.buffer?.entries.find(({ start, end }) => start <= atMs && atMs < end)
      return found?.mark === undefined ? null : { mark: found.mark, intoMs: atMs - found.start }
    },
    plays: () => plays,
    passes: (ms) => {
      const buffered = given?.buffer?.buffered
      if (buffered === undefined || isPaused) return 0
      const index = Array.from({ length: buffered.length }, (_, at) => at).find(
        (at) => buffered.start(at) <= playhead + 1e-6 && playhead < buffered.end(at),
      )
      if (index === undefined) return 0
      for (const { resolve } of waiting) resolve()
      waiting = []
      const hereMs = (buffered.end(index) - playhead) * 1000
      if (startingMs === 0 && hereMs < speaker.startsWithMs) return 0
      startingMs += ms
      if (startingMs <= speaker.startsAfterMs) return 0
      const before = playhead
      const next = playhead + (ms * audio.playbackRate * speaker.speed) / 1000
      playhead = Math.min(buffered.end(index), next)
      return (playhead - before) * 1000
    },
  }
  Object.defineProperties(audio, {
    currentTime: {
      get: () => playhead,
      set: () => {
        // WebKit stays most of a second behind after it.
        throw new Error('the sound is never sent to another moment')
      },
    },
    srcObject: {
      get: () => given,
      set: (value: unknown) => {
        aborts()
        given = value instanceof FakeMediaSource ? value : null
        if (given !== null) sources += 1
        const source = given
        playhead = 0
        startingMs = 0
        isPaused = true
        queueMicrotask(() => source?.open())
      },
    },
    paused: { get: () => isPaused },
    play: {
      value: () => {
        plays += 1
        if (speaker.needsTouch) {
          return Promise.reject(new DOMException('touch first', 'NotAllowedError'))
        }
        isPaused = false
        return new Promise<void>((resolve, reject) => {
          waiting = [...waiting, { resolve, reject }]
        })
      },
    },
    pause: {
      value: () => {
        isPaused = true
        aborts()
      },
    },
    load: { value: () => undefined },
  })
  return speaker
}
