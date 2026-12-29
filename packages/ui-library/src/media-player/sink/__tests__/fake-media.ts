/** A media source without a decoder: it reads the fragments and knows what is buffered. */
import { vi } from 'vitest'
import { findMediaSource, type MediaSourceChoice } from '../media-source'

const text = (bytes: Uint8Array, at: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + 4))

interface Entry {
  readonly start: number
  readonly end: number
}

/** Media time of every picture in an append. */
function picturesIn(data: Uint8Array): readonly Entry[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const found: Entry[] = []
  let start = 0
  for (let at = 4; at < data.length - 4; at += 1) {
    if (text(data, at) === 'tfdt') start = view.getUint32(at + 12)
    if (text(data, at) === 'trun') {
      found.push({ start, end: start + view.getUint32(at + 16) })
    }
  }
  return found
}

export class FakeSourceBuffer extends EventTarget {
  updating = false
  entries: readonly Entry[] = []
  readonly appends: {
    readonly bytes: number
    readonly pictures: number
    readonly init: boolean
  }[] = []
  readonly types: string[]
  fullOnce = false
  constructor(mime: string) {
    super()
    this.types = [mime]
  }
  get buffered(): TimeRanges {
    const [first] = this.entries
    const last = this.entries.at(-1)
    const range = first === undefined || last === undefined ? null : { first, last }
    return {
      length: range === null ? 0 : 1,
      start: () => (range?.first.start ?? 0) / 1000,
      end: () => (range?.last.end ?? 0) / 1000,
    }
  }
  changeType(mime: string): void {
    this.types.push(mime)
  }
  appendBuffer(data: Uint8Array): void {
    if (this.fullOnce) {
      this.fullOnce = false
      throw new DOMException('full', 'QuotaExceededError')
    }
    const pictures = picturesIn(data)
    this.entries = [...this.entries, ...pictures]
    this.appends.push({
      bytes: data.length,
      pictures: pictures.length,
      init: text(data, 4) === 'ftyp',
    })
    this.update()
  }
  remove(start: number, end: number): void {
    this.entries = this.entries.filter((one) => one.end <= start * 1000 || one.start >= end * 1000)
    this.update()
  }
  private update(): void {
    this.updating = true
    queueMicrotask(() => {
      this.updating = false
      this.dispatchEvent(new Event('updateend'))
    })
  }
}

export class FakeMediaSource extends EventTarget {
  readyState = 'closed'
  buffer: FakeSourceBuffer | null = null
  addSourceBuffer(mime: string): FakeSourceBuffer {
    this.buffer = new FakeSourceBuffer(mime)
    return this.buffer
  }
  open(): void {
    this.readyState = 'open'
    this.dispatchEvent(new Event('sourceopen'))
  }
}

export interface FakeScreen {
  readonly video: HTMLVideoElement
  /** The browser draws the picture at this media time (default: where the playhead is). */
  readonly draw: (seconds?: number) => void
  readonly source: () => FakeMediaSource
  readonly choice: MediaSourceChoice
}

/** @param takes what the video element accepts: WebKit the source, the others its address only. */
export function fakeScreen(
  canPlay: (mime: string) => boolean = () => true,
  takes: 'source' | 'address' = 'source',
): FakeScreen {
  const sources: FakeMediaSource[] = []
  // The browser's own classes are what the sink is typed with; only these members are used.
  class Source extends FakeMediaSource {
    constructor() {
      super()
      sources.push(this)
    }
    static readonly isTypeSupported = canPlay
  }
  vi.stubGlobal('MediaSource', Source)
  // A browser opens the source once a video element points to it.
  const opens = (): void => queueMicrotask(() => sources.at(-1)?.open())
  URL.createObjectURL = () => {
    opens()
    return 'blob:one'
  }
  URL.revokeObjectURL = () => undefined
  const video = document.createElement('video')
  let given: unknown = null
  let playhead = 0
  let waiting: readonly VideoFrameRequestCallback[] = []
  Object.defineProperties(video, {
    currentTime: {
      get: () => playhead,
      set: (value: number) => {
        playhead = value
      },
    },
    srcObject: {
      configurable: true,
      get: () => given,
      set: (value: unknown) => {
        if (value !== null && takes === 'address') throw new TypeError('not a stream')
        given = value
        if (value !== null) opens()
      },
    },
    paused: { get: () => false },
    play: { value: async () => undefined },
    load: { value: () => undefined },
    requestVideoFrameCallback: {
      value: (callback: VideoFrameRequestCallback) => {
        waiting = [...waiting, callback]
        return waiting.length
      },
    },
    cancelVideoFrameCallback: {
      value: () => {
        waiting = []
      },
    },
  })
  const source = (): FakeMediaSource => {
    const last = sources.at(-1)
    if (last === undefined) throw new Error('no media source')
    return last
  }
  return {
    video,
    source,
    draw: (seconds) => {
      playhead = seconds ?? playhead
      const told = waiting
      waiting = []
      const metadata = {
        mediaTime: playhead,
        expectedDisplayTime: 0,
        presentationTime: 0,
        presentedFrames: 1,
        width: 320,
        height: 180,
      }
      for (const callback of told) callback(0, metadata)
    },
    choice: foundIn({ MediaSource: Source }),
  }
}

function foundIn(scope: object): MediaSourceChoice {
  const choice = findMediaSource(scope)
  if (choice === null) throw new Error('no media source')
  return choice
}
