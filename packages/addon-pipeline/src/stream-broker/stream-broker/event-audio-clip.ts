/**
 * The audio of a notification clip, cut from the SAME wall-clock window as its
 * video (planning#1172).
 *
 * The broker keeps a small ring of the camera's raw audio frames beside the clip
 * ring (`StreamBroker.getAudioClipBuffer`). This module turns the frames inside
 * a production's coverage into one `audio/mp4` (an `.m4a` for the phone):
 *
 * - AAC is wrapped in ADTS (unless already framed) and COPIED — no re-encode.
 * - G.711 (PCMU/PCMA) is transcoded to AAC, because no phone plays raw G.711 in
 *   an mp4.
 * - Anything else (Opus) is named `codec-unsupported`, never guessed at.
 *
 * Pure of the broker: `spawn` and the ffmpeg path are injected, like
 * `gif-from-mp4.ts`. Every outcome is a typed value — an absent audio artifact
 * always carries its reason.
 */
import type { ChildProcess, spawn as nodeSpawn } from 'node:child_process'

import type { EncodedPacket, EventMediaAudioOmitted, IScopedLogger } from '@dominevo/types'

/** An event audio artifact above this is not worth the push budget. */
/** Worst-case retained audio rate: AAC up to about 32 kB/s (G.711 is 8 kB/s). */
export const AUDIO_RING_BYTES_PER_SEC = 32_000
const AUDIO_RING_HEADROOM = 1.5
const AUDIO_RING_FLOOR_BYTES = 64 * 1024
/** The safety ceiling, whatever retention is asked. */
export const AUDIO_RING_CEILING_BYTES = 4 * 1024 * 1024

/**
 * The audio ring's byte budget for `seconds` of retention: the worst-case bitrate times the
 * retention with headroom, so the ASKED seconds survive for G.711 and AAC, bounded above.
 */
export function audioRingMaxBytes(seconds: number): number {
  const wanted = Math.ceil(seconds * AUDIO_RING_BYTES_PER_SEC * AUDIO_RING_HEADROOM)
  return Math.min(AUDIO_RING_CEILING_BYTES, Math.max(AUDIO_RING_FLOOR_BYTES, wanted))
}

export const EVENT_AUDIO_MAX_BYTES = 512 * 1024

/** A transcode that has not finished by now will not finish inside the drain. */
const EVENT_AUDIO_TIMEOUT_MS = 15_000

/** What the ring's raw frames are, learned from the SDP or the push declaration. */
export interface AudioClipFormat {
  /** Lowercase: `aac`, `pcmu`, `pcma`, `opus`, … */
  readonly codec: string
  readonly sampleRate: number
  readonly channels: number
  /** AAC AudioSpecificConfig (object type, when known). */
  readonly objectType?: number
}

export interface AudioWindow {
  readonly fromTs: number
  readonly toTs: number
}

export type EventAudioResult =
  | { readonly bytes: Uint8Array; readonly mode: 'copy' | 'encode' }
  | { readonly omitted: EventMediaAudioOmitted }

export interface ProduceEventAudioInput {
  readonly deviceId: number
  /** The audio plane is muted broker-side right now. */
  readonly muted: boolean
  /** The source negotiated an audio track at all. */
  readonly hasAudioTrack: boolean
  readonly format: AudioClipFormat | null
  readonly frames: readonly EncodedPacket[]
  readonly window: AudioWindow
  /** The node's pinned ffmpeg; `null` = none. */
  readonly ffmpegPath: string | null
  readonly spawnFn: typeof nodeSpawn
  readonly logger?: IScopedLogger
}

/**
 * The wall-clock window of the video cut, in the audio ring's clock. `windowCoverage` pins the
 * NEWEST video packet to the cut's `nowMs`; the audio frames carry their true arrival time, so
 * when the newest video packet arrived `lag` ms before `nowMs` (a stalled camera) the window
 * shifts back by that lag, or the audio would belong to a later moment than the picture.
 */
export function audioWindowOf(
  coverage: AudioWindow,
  nowMs: number,
  newestVideoArrivalMs: number | null,
): AudioWindow {
  const lag = newestVideoArrivalMs === null ? 0 : Math.max(0, nowMs - newestVideoArrivalMs)
  return { fromTs: coverage.fromTs - lag, toTs: coverage.toTs - lag }
}

/** The frames whose arrival time falls inside the video's coverage. */
export function selectAudioWindow(
  frames: readonly EncodedPacket[],
  window: AudioWindow,
): readonly EncodedPacket[] {
  return frames.filter((f) => f.pts >= window.fromTs && f.pts <= window.toTs)
}

const ADTS_RATES: readonly number[] = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
]

/** True when the frame already starts with an ADTS sync word. */
export function isAdts(frame: Uint8Array): boolean {
  return frame.length >= 7 && frame[0] === 0xff && (frame[1]! & 0xf6) === 0xf0
}

/** Prefix one raw AAC access unit with a 7-byte ADTS header (no-op if framed). */
export function wrapAdts(frame: Uint8Array, format: AudioClipFormat): Uint8Array {
  if (isAdts(frame)) return frame
  const rateIdx = Math.max(0, ADTS_RATES.indexOf(format.sampleRate))
  const profile = Math.max(0, Math.min(3, (format.objectType ?? 2) - 1))
  const channels = Math.max(1, Math.min(7, format.channels))
  const len = frame.length + 7
  const out = new Uint8Array(len)
  out[0] = 0xff
  out[1] = 0xf1 // MPEG-4, layer 0, no CRC
  out[2] = (profile << 6) | (rateIdx << 2) | (channels >> 2)
  out[3] = ((channels & 3) << 6) | (len >> 11)
  out[4] = (len >> 3) & 0xff
  out[5] = ((len & 7) << 5) | 0x1f
  out[6] = 0xfc
  out.set(frame, 7)
  return out
}

export interface EventAudioFfmpegPlan {
  readonly args: readonly string[]
  readonly mode: 'copy' | 'encode'
}

const MP4_OUT = ['-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'] as const

/** The ffmpeg argv for a codec, or `null` when it cannot be put in an mp4. */
export function eventAudioFfmpegPlan(format: AudioClipFormat): EventAudioFfmpegPlan | null {
  const head = ['-hide_banner', '-loglevel', 'error'] as const
  if (format.codec === 'aac') {
    return {
      mode: 'copy',
      args: [...head, '-f', 'aac', '-i', 'pipe:0', '-c:a', 'copy', ...MP4_OUT],
    }
  }
  if (format.codec === 'pcmu' || format.codec === 'pcma') {
    const demuxer = format.codec === 'pcmu' ? 'mulaw' : 'alaw'
    return {
      mode: 'encode',
      args: [
        ...head,
        '-f',
        demuxer,
        '-ar',
        String(format.sampleRate),
        '-ac',
        String(format.channels),
        '-i',
        'pipe:0',
        '-c:a',
        'aac',
        '-b:a',
        '32k',
        '-ar',
        '16000',
        '-ac',
        '1',
        ...MP4_OUT,
      ],
    }
  }
  return null
}

/** The bytes fed to ffmpeg stdin for this codec. */
export function eventAudioInput(
  frames: readonly EncodedPacket[],
  format: AudioClipFormat,
): Uint8Array {
  const parts = frames.map((f) => (format.codec === 'aac' ? wrapAdts(f.data, format) : f.data))
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/**
 * Resolve the audio for one production. The order of the answers is the
 * contract: muted, no track, codec, nothing retained, no ffmpeg, then the cut.
 */
export async function produceEventAudio(input: ProduceEventAudioInput): Promise<EventAudioResult> {
  const omit = (reason: EventMediaAudioOmitted): EventAudioResult => {
    input.logger?.info('event audio omitted', {
      tags: { deviceId: input.deviceId },
      meta: { reason },
    })
    return { omitted: reason }
  }
  if (input.muted) return omit('muted')
  if (!input.hasAudioTrack || input.format === null) return omit('no-audio-track')
  const plan = eventAudioFfmpegPlan(input.format)
  if (plan === null) return omit('codec-unsupported')
  const frames = selectAudioWindow(input.frames, input.window)
  if (frames.length === 0) return omit('not-retained')
  if (input.ffmpegPath === null) return omit('no-ffmpeg')

  let bytes: Uint8Array
  try {
    bytes = await runFfmpeg(input, plan.args, eventAudioInput(frames, input.format))
  } catch (err) {
    input.logger?.warn('event audio encode failed', {
      tags: { deviceId: input.deviceId },
      meta: {
        error: err instanceof Error ? err.message : String(err),
        frames: frames.length,
      },
    })
    return { omitted: 'encode-failed' }
  }
  if (bytes.length > EVENT_AUDIO_MAX_BYTES) {
    input.logger?.warn('event audio over budget', {
      tags: { deviceId: input.deviceId },
      meta: { bytes: bytes.length, max: EVENT_AUDIO_MAX_BYTES },
    })
    return { omitted: 'over-budget' }
  }
  input.logger?.info('event audio produced', {
    tags: { deviceId: input.deviceId },
    meta: { mode: plan.mode, frames: frames.length, bytes: bytes.length },
  })
  return { bytes, mode: plan.mode }
}

function runFfmpeg(
  input: ProduceEventAudioInput,
  args: readonly string[],
  stdin: Uint8Array,
): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    const proc: ChildProcess = input.spawnFn(input.ffmpegPath ?? '', [...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const chunks: Buffer[] = []
    let stderrTail = ''
    let done = false
    const settle = (err: Error | null, out?: Uint8Array): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (proc.exitCode === null && proc.signalCode === null) {
        try {
          proc.kill('SIGKILL')
        } catch {
          /* already gone */
        }
      }
      try {
        proc.stdout?.removeAllListeners()
        proc.stderr?.removeAllListeners()
        proc.stdin?.destroy()
      } catch {
        /* nothing to detach */
      }
      if (err !== null) reject(err)
      else resolve(out ?? new Uint8Array(0))
    }
    const timer = setTimeout(
      () => settle(new Error('event audio encode timed out')),
      EVENT_AUDIO_TIMEOUT_MS,
    )
    timer.unref?.()
    proc.stdout?.on('data', (c: Buffer) => chunks.push(c))
    proc.stderr?.on('data', (c: Buffer) => {
      stderrTail = (stderrTail + c.toString()).slice(-400)
    })
    proc.on('error', (err: unknown) => settle(err instanceof Error ? err : new Error(String(err))))
    proc.on('close', (code: number | null) => {
      if (code !== 0) {
        settle(new Error(`ffmpeg event audio exited ${code}: ${stderrTail}`))
        return
      }
      const out = Buffer.concat(chunks)
      if (out.byteLength === 0) {
        settle(new Error('event audio encode produced no bytes'))
        return
      }
      const bytes = new Uint8Array(out.byteLength)
      bytes.set(out)
      settle(null, bytes)
    })
    proc.stdin?.on('error', () => {})
    proc.stdin?.end(stdin)
  })
}
