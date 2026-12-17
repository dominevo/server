/**
 * ONE AAC encoder per camera, shared by every listening watch session (planning#1282 P3e-2).
 *
 * The first listener opens a broker audio subscription and starts the encoder; each further
 * listener only takes a reference. The last release starts a short linger, after which the
 * subscription is dropped and ffmpeg stopped, so a watch that flips between screens does not
 * pay a spawn per flip. Memory is the segment window only (a few KB per second of audio).
 *
 * Decoded PCM comes from the broker's audio-chunk plane (`f32le`, any rate); ffmpeg is told the
 * rate and channel count of what it is fed and restarts when they change. The binary is the
 * node's pinned ffmpeg, handed in by the caller, never a bare `ffmpeg`.
 *
 * Every exit of the child is one line tagged with the camera. A child that dies by itself ends
 * the AUDIO of that camera (its playlist answers `source-unavailable`); the frame sessions that
 * hold references are not touched.
 */
import type { IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'

import { AdtsSegmenter } from './adts-segmenter.js'
import { SegmentWindow } from './audio-playlist.js'

/** The decoded audio of one camera: a poll source, released when the encoder stops. */
export interface WatchAudioSubscription {
  pull(maxCount: number): Promise<readonly WatchAudioChunk[]>
  release(): Promise<void>
}

export interface WatchAudioChunk {
  readonly data: Buffer
  readonly sampleRate: number
  readonly channels: number
}

export interface WatchAudioSourcePort {
  /** `null` when this node cannot serve that camera's audio. */
  subscribe(deviceId: number): Promise<WatchAudioSubscription | null>
}

export interface AudioChildStdin {
  /** Bytes queued for the child and not yet taken; absent on a fake that has no queue. */
  readonly writableLength?: number
  write(chunk: Buffer): boolean
  end(): void
  on(event: 'error' | 'drain', listener: () => void): unknown
  once(event: 'drain', listener: () => void): unknown
}

export interface AudioChild {
  readonly stdin: AudioChildStdin | null
  readonly stdout: NodeJS.ReadableStream | null
  readonly stderr: NodeJS.ReadableStream | null
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
  on(event: 'error', listener: (err: Error) => void): unknown
  kill(signal?: NodeJS.Signals): boolean
}

export type AudioChildSpawn = (command: string, args: readonly string[]) => AudioChild

/** Bytes the encoder's stdin may hold; past it a chunk is dropped, never queued (~2 s of 16 kHz f32le). */
export const WATCH_AUDIO_STDIN_CAP_BYTES = 128 * 1024
/** At most one drop line per camera this often. */
const DROP_LOG_EVERY_MS = 10_000
/** The tail of the child's stderr kept for its exit line. */
const STDERR_TAIL_BYTES = 2_048

export const WATCH_AUDIO_OUTPUT_RATE = 16_000
export const WATCH_AUDIO_BITRATE = '32k'

/** The argv, exposed so a spec reads the contract. */
export function buildWatchAudioArgs(input: {
  readonly sampleRate: number
  readonly channels: number
}): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'warning',
    '-f',
    'f32le',
    '-ar',
    String(input.sampleRate),
    '-ac',
    String(input.channels),
    '-i',
    'pipe:0',
    '-vn',
    '-ac',
    '1',
    '-ar',
    String(WATCH_AUDIO_OUTPUT_RATE),
    '-c:a',
    'aac',
    '-profile:a',
    'aac_low',
    '-b:a',
    WATCH_AUDIO_BITRATE,
    '-f',
    'adts',
    'pipe:1',
  ]
}

export interface WatchAudioEncodersDeps {
  readonly logger: IScopedLogger
  readonly source: WatchAudioSourcePort
  readonly spawn: AudioChildSpawn
  /** The node's pinned ffmpeg, or `null` (then audio is unavailable). */
  readonly ffmpegPath: () => string | null
  readonly segmentMs: number
  readonly windowSegments: number
  readonly lingerMs: number
  readonly pullMs?: number
  readonly now?: () => number
}

/** What a listener holds. */
export interface WatchAudioLease {
  readonly deviceId: number
  /** The camera's live window; `ended` is the reason once the encoder died on its own. */
  readonly window: SegmentWindow
  readonly ended: () => string | null
  release(): void
}

interface Entry {
  readonly deviceId: number
  readonly window: SegmentWindow
  readonly segmenter: AdtsSegmenter
  refs: number
  subscription: WatchAudioSubscription
  child: AudioChild | null
  childFormat: string | null
  pumping: boolean
  pump: NodeJS.Timeout | null
  linger: NodeJS.Timeout | null
  stopping: boolean
  ended: string | null
  /** The end of the current child's stderr. */
  stderrTail: string
  droppedChunks: number
  lastDropLogAt: number
}

export interface WatchAudioEncoders {
  /** `null` when this camera's audio cannot be had; the caller then offers none. */
  acquire(deviceId: number): Promise<WatchAudioLease | null>
  /** Cameras with an encoder (running or lingering). */
  size(): number
  dispose(): Promise<void>
}

export function createWatchAudioEncoders(deps: WatchAudioEncodersDeps): WatchAudioEncoders {
  const entries = new Map<number, Entry>()
  const opening = new Map<number, Promise<Entry | null>>()
  const pullMs = deps.pullMs ?? 200
  const now = deps.now ?? Date.now

  const killChild = (entry: Entry, why: string): void => {
    const child = entry.child
    entry.child = null
    entry.childFormat = null
    if (child === null) return
    try {
      child.stdin?.end()
    } catch {
      // Already closed: the exit line says the rest.
    }
    child.kill('SIGTERM')
    deps.logger.debug('watch audio: encoder stop requested', {
      tags: { deviceId: entry.deviceId },
      meta: { why },
    })
  }

  const teardown = async (entry: Entry, why: string): Promise<void> => {
    entry.stopping = true
    if (entry.pump !== null) clearInterval(entry.pump)
    if (entry.linger !== null) clearTimeout(entry.linger)
    entry.pump = null
    entry.linger = null
    killChild(entry, why)
    if (entries.get(entry.deviceId) === entry) entries.delete(entry.deviceId)
    try {
      await entry.subscription.release()
    } catch (err) {
      deps.logger.warn('watch audio: releasing the audio subscription failed', {
        tags: { deviceId: entry.deviceId },
        meta: { error: errMsg(err) },
      })
    }
    deps.logger.info('watch audio: encoder stopped', {
      tags: { deviceId: entry.deviceId },
      meta: { why },
    })
  }

  const startChild = (entry: Entry, chunk: WatchAudioChunk): boolean => {
    const binary = deps.ffmpegPath()
    if (binary === null) {
      entry.ended = 'no pinned ffmpeg on this node'
      deps.logger.error('watch audio: refused — no pinned ffmpeg on this node', {
        tags: { deviceId: entry.deviceId },
      })
      return false
    }
    const format = `${String(chunk.sampleRate)}/${String(chunk.channels)}`
    let child: AudioChild
    try {
      child = deps.spawn(
        binary,
        buildWatchAudioArgs({ sampleRate: chunk.sampleRate, channels: chunk.channels }),
      )
    } catch (err) {
      entry.ended = `spawn failed: ${errMsg(err)}`
      deps.logger.error('watch audio: the encoder could not be started', {
        tags: { deviceId: entry.deviceId },
        meta: { error: errMsg(err) },
      })
      return false
    }
    entry.child = child
    entry.childFormat = format
    entry.segmenter.discardPartial()
    entry.stderrTail = ''
    child.stderr?.on('data', (data: Buffer) => {
      entry.stderrTail = `${entry.stderrTail}${data.toString('utf8')}`.slice(-STDERR_TAIL_BYTES)
    })
    child.stdout?.on('data', (data: Buffer) => entry.segmenter.push(data))
    child.stdin?.on('error', () => undefined)
    child.on('error', (err) => {
      deps.logger.warn('watch audio: the encoder process errored', {
        tags: { deviceId: entry.deviceId },
        meta: { error: err.message },
      })
    })
    child.on('exit', (code, signal) => {
      const requested = entry.child !== child
      const meta = { code, signal, format, requested, stderrTail: entry.stderrTail }
      if (requested || entry.stopping) {
        deps.logger.info('watch audio: encoder exited', {
          tags: { deviceId: entry.deviceId },
          meta,
        })
        return
      }
      deps.logger.warn('watch audio: encoder died — audio of this camera ends', {
        tags: { deviceId: entry.deviceId },
        meta,
      })
      entry.child = null
      entry.ended = `encoder exited (code ${String(code)}, signal ${String(signal)})`
      void teardown(entry, 'encoder-died')
    })
    deps.logger.info('watch audio: encoder started', {
      tags: { deviceId: entry.deviceId },
      meta: { format, outputRate: WATCH_AUDIO_OUTPUT_RATE, bitrate: WATCH_AUDIO_BITRATE },
    })
    return true
  }

  /** A chunk the encoder could not take is dropped and counted; the line is rate-limited (D391). */
  const dropChunk = (entry: Entry): void => {
    entry.droppedChunks += 1
    const at = now()
    if (at - entry.lastDropLogAt < DROP_LOG_EVERY_MS) return
    entry.lastDropLogAt = at
    deps.logger.warn('watch audio: the encoder is not keeping up — audio chunks dropped', {
      tags: { deviceId: entry.deviceId },
      meta: { droppedChunks: entry.droppedChunks, capBytes: WATCH_AUDIO_STDIN_CAP_BYTES },
    })
  }

  const feed = async (entry: Entry): Promise<void> => {
    if (entry.pumping || entry.stopping) return
    entry.pumping = true
    try {
      const chunks = await entry.subscription.pull(16)
      for (const chunk of chunks) {
        const format = `${String(chunk.sampleRate)}/${String(chunk.channels)}`
        if (entry.child !== null && entry.childFormat !== format) killChild(entry, 'format-changed')
        if (entry.child === null && !startChild(entry, chunk)) {
          void teardown(entry, 'encoder-unavailable')
          return
        }
        const stdin = entry.child?.stdin
        if (stdin === null || stdin === undefined) continue
        if ((stdin.writableLength ?? 0) > WATCH_AUDIO_STDIN_CAP_BYTES) {
          dropChunk(entry)
          continue
        }
        stdin.write(chunk.data)
      }
    } catch (err) {
      entry.ended = `audio source failed: ${errMsg(err)}`
      deps.logger.warn('watch audio: the audio source failed — audio of this camera ends', {
        tags: { deviceId: entry.deviceId },
        meta: { error: errMsg(err) },
      })
      void teardown(entry, 'source-failed')
    } finally {
      entry.pumping = false
    }
  }

  const open = async (deviceId: number): Promise<Entry | null> => {
    let subscription: WatchAudioSubscription | null
    try {
      subscription = await deps.source.subscribe(deviceId)
    } catch (err) {
      deps.logger.warn('watch audio: the audio subscription failed', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      return null
    }
    if (subscription === null) return null
    const window = new SegmentWindow(deps.windowSegments)
    const entry: Entry = {
      deviceId,
      window,
      segmenter: new AdtsSegmenter({
        targetMs: deps.segmentMs,
        onSegment: (segment) => window.add(segment),
      }),
      refs: 0,
      subscription,
      child: null,
      childFormat: null,
      pumping: false,
      pump: null,
      linger: null,
      stopping: false,
      ended: null,
      stderrTail: '',
      droppedChunks: 0,
      lastDropLogAt: 0,
    }
    entry.pump = setInterval(() => void feed(entry), pullMs)
    entry.pump.unref?.()
    entries.set(deviceId, entry)
    deps.logger.info('watch audio: listening on a camera', { tags: { deviceId } })
    return entry
  }

  return {
    async acquire(deviceId) {
      let entry = entries.get(deviceId) ?? null
      if (entry === null) {
        const pending = opening.get(deviceId) ?? open(deviceId)
        opening.set(deviceId, pending)
        try {
          entry = await pending
        } finally {
          if (opening.get(deviceId) === pending) opening.delete(deviceId)
        }
      }
      if (entry === null) return null
      const held = entry
      if (held.linger !== null) {
        clearTimeout(held.linger)
        held.linger = null
      }
      held.refs += 1
      let released = false
      return {
        deviceId,
        window: held.window,
        ended: () => held.ended,
        release() {
          if (released) return
          released = true
          held.refs -= 1
          if (held.refs > 0 || held.stopping) return
          held.linger = setTimeout(() => void teardown(held, 'last-listener-left'), deps.lingerMs)
          held.linger.unref?.()
        },
      }
    },
    size: () => entries.size,
    async dispose() {
      await Promise.all([...entries.values()].map((e) => teardown(e, 'shutdown')))
    },
  }
}
