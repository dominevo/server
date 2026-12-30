/** A media source without a decoder: it reads the fragments and knows what is buffered. */
import { vi } from 'vitest'
import { findMediaSource, type MediaSourceChoice } from '../media-source'

const text = (bytes: Uint8Array, at: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + 4))

interface Entry {
  readonly start: number
  readonly end: number
  /** Of sound only: the first two bytes of the frame that is played there. */
  readonly mark?: number
}

interface Read {
  /** Of every sample in an append, in ms. */
  readonly entries: readonly Entry[]
  readonly timescale: number
}

const PICTURE_SCALE = 1000

/** Pictures are in ms; a track of sound says in what it counts. */
function samplesIn(data: Uint8Array, known: number): Read {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const entries: Entry[] = []
  let timescale = known
  let start = 0
  const ms = (units: number): number => (units * 1000) / timescale
  for (let at = 4; at < data.length - 4; at += 1) {
    if (text(data, at) === 'mdhd') timescale = view.getUint32(at + 16)
    if (text(data, at) === 'tfdt') start = Number(view.getBigUint64(at + 8))
    if (text(data, at) === 'trun') {
      entries.push({ start: ms(start), end: ms(start + view.getUint32(at + 16)) })
    }
    const last = entries.at(-1)
    if (
      timescale !== PICTURE_SCALE &&
      text(data, at) === 'mdat' &&
      last !== undefined &&
      at + 6 <= data.length
    ) {
      entries.splice(-1, 1, { ...last, mark: view.getUint16(at + 4) })
    }
  }
  return { entries, timescale }
}

/** A browser sees no hole where there is less than that. */
const HOLE_MS = 0.5

const rangesOf = (entries: readonly Entry[]): readonly Entry[] =>
  entries
    .toSorted((one, other) => one.start - other.start)
    .reduce<readonly Entry[]>((ranges, entry) => {
      const last = ranges.at(-1)
      if (last === undefined || entry.start - last.end > HOLE_MS) return [...ranges, entry]
      return [...ranges.slice(0, -1), { start: last.start, end: Math.max(last.end, entry.end) }]
    }, [])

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
  private timescale = PICTURE_SCALE
  private ranges: readonly Entry[] = []
  constructor(mime: string) {
    super()
    this.types = [mime]
  }
  get buffered(): TimeRanges {
    const { ranges } = this
    return {
      length: ranges.length,
      start: (index) => (ranges[index]?.start ?? 0) / 1000,
      end: (index) => (ranges[index]?.end ?? 0) / 1000,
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
    const { entries: pictures, timescale } = samplesIn(data, this.timescale)
    this.timescale = timescale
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
    this.ranges = rangesOf(this.entries)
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
  /** The browser is on its way to where the playhead was put, or arrived. */
  readonly seeks: (isSeeking: boolean) => void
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
  let mine: FakeMediaSource | null = null
  let playhead = 0
  let isPaused = false
  let isSeeking = false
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
        if (value === null) return
        const source = sources.find((one) => one === value)
        mine = source ?? null
        queueMicrotask(() => source?.open())
      },
    },
    paused: { get: () => isPaused },
    seeking: { get: () => isSeeking },
    play: {
      configurable: true,
      writable: true,
      value: async () => {
        isPaused = false
      },
    },
    pause: {
      value: () => {
        isPaused = true
      },
    },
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
    const last = mine ?? sources.at(-1)
    if (last === undefined) throw new Error('no media source')
    return last
  }
  return {
    video,
    source,
    seeks: (value) => {
      isSeeking = value
      if (!value) video.dispatchEvent(new Event('seeked'))
    },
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
