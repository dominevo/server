/** An audio element that plays what is in its source, when it is allowed to, by the clock of the test. */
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
  readonly plays: () => number
}

export function fakeSpeaker(): FakeSpeaker {
  const audio = document.createElement('audio')
  let given: FakeMediaSource | null = null
  let playhead = 0
  let isPaused = true
  let plays = 0
  const speaker: FakeSpeaker = {
    audio,
    needsTouch: false,
    speed: 1,
    source: () => given,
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
        given = value instanceof FakeMediaSource ? value : null
        const source = given
        playhead = 0
        queueMicrotask(() => source?.open())
      },
    },
    paused: { get: () => isPaused },
    play: {
      value: async () => {
        plays += 1
        if (speaker.needsTouch) throw new DOMException('touch first', 'NotAllowedError')
        isPaused = false
      },
    },
    pause: {
      value: () => {
        isPaused = true
      },
    },
    load: { value: () => undefined },
  })
  return speaker
}
