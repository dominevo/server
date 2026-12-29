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

import {
  AAC_OUTPUT_BITRATE,
  AAC_OUTPUT_RATE,
  type AacEncoderChild,
  type AudioChildSpawn,
  buildAacEncoderArgs,
  ENCODER_STDIN_CAP_BYTES,
  type EncoderExit,
  startAacEncoderChild,
} from '../aac/aac-encoder-child.js'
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

/** At most one drop line per camera this often. */
const DROP_LOG_EVERY_MS = 10_000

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
  child: AacEncoderChild | null
  childFormat: string | null
  pumping: boolean
  pump: NodeJS.Timeout | null
  linger: NodeJS.Timeout | null
  stopping: boolean
  ended: string | null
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
    child.stop()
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

  const childExited = (entry: Entry, format: string, exit: EncoderExit): void => {
    const meta = { ...exit, format }
    if (exit.requested || entry.stopping) {
      deps.logger.info('watch audio: encoder exited', { tags: { deviceId: entry.deviceId }, meta })
      return
    }
    deps.logger.warn('watch audio: encoder died — audio of this camera ends', {
      tags: { deviceId: entry.deviceId },
      meta,
    })
    entry.child = null
    entry.ended = `encoder exited (code ${String(exit.code)}, signal ${String(exit.signal)})`
    void teardown(entry, 'encoder-died')
  }

  const startChild = (entry: Entry, chunk: WatchAudioChunk): AacEncoderChild | null => {
    const binary = deps.ffmpegPath()
    if (binary === null) {
      entry.ended = 'no pinned ffmpeg on this node'
      deps.logger.error('watch audio: refused — no pinned ffmpeg on this node', {
        tags: { deviceId: entry.deviceId },
      })
      return null
    }
    const { sampleRate, channels } = chunk
    const format = `${String(sampleRate)}/${String(channels)}`
    entry.segmenter.discardPartial()
    try {
      entry.child = startAacEncoderChild({
        spawn: deps.spawn,
        binary,
        args: buildAacEncoderArgs({ encoding: 'f32le', sampleRate, channels }),
        onBytes: (bytes) => entry.segmenter.push(bytes),
        onError: (error) =>
          deps.logger.warn('watch audio: the encoder process errored', {
            tags: { deviceId: entry.deviceId },
            meta: { error },
          }),
        onExit: (exit) => childExited(entry, format, exit),
      })
    } catch (err) {
      entry.ended = `spawn failed: ${errMsg(err)}`
      deps.logger.error('watch audio: the encoder could not be started', {
        tags: { deviceId: entry.deviceId },
        meta: { error: errMsg(err) },
      })
      return null
    }
    entry.childFormat = format
    deps.logger.info('watch audio: encoder started', {
      tags: { deviceId: entry.deviceId },
      meta: { format, outputRate: AAC_OUTPUT_RATE, bitrate: AAC_OUTPUT_BITRATE },
    })
    return entry.child
  }

  /** A chunk the encoder could not take is dropped and counted; the line is rate-limited (D391). */
  const dropChunk = (entry: Entry): void => {
    entry.droppedChunks += 1
    const at = now()
    if (at - entry.lastDropLogAt < DROP_LOG_EVERY_MS) return
    entry.lastDropLogAt = at
    deps.logger.warn('watch audio: the encoder is not keeping up — audio chunks dropped', {
      tags: { deviceId: entry.deviceId },
      meta: { droppedChunks: entry.droppedChunks, capBytes: ENCODER_STDIN_CAP_BYTES },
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
        const child = entry.child ?? startChild(entry, chunk)
        if (child === null) {
          void teardown(entry, 'encoder-unavailable')
          return
        }
        if (!child.write(chunk.data)) dropChunk(entry)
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
