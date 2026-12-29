/**
 * One ffmpeg child that turns sound into AAC: how it is started, fed, watched and stopped. Who
 * listens, what it is fed and what a dead one means is its owner's: the watch's playlists
 * (`watch-audio/`) and the live streams of our own protocol (`camera-sound/`).
 */
import { spawn } from 'node:child_process'
import { errMsg } from '@dominevo/types'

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

export const spawnEncoderChild: AudioChildSpawn = (command, args) =>
  spawn(command, [...args], { stdio: ['pipe', 'pipe', 'pipe'] })

export const AAC_OUTPUT_RATE = 16_000
/**
 * A frame is always 1024 samples and the encoder holds back two of them, so the rate decides how far
 * the sound comes behind its picture: 266 ms at 16 kHz, 149 ms at this one, for the same work.
 */
export const LIVE_AAC_RATE = 32_000
export const AAC_OUTPUT_BITRATE = '32k'

/** Bytes the encoder's stdin may hold; past it a chunk is dropped, never queued (~2 s of 16 kHz f32le). */
export const ENCODER_STDIN_CAP_BYTES = 128 * 1024
/** The tail of the child's stderr kept for its exit line. */
const STDERR_TAIL_BYTES = 2_048

/** What the child is fed, named as ffmpeg names it. */
export interface EncoderInput {
  /** `ogg`: Opus packets (`ogg-opus.ts`), which say their rate and channels themselves. */
  readonly encoding: 'f32le' | 'mulaw' | 'alaw' | 'ogg'
  readonly sampleRate: number
  readonly channels: number
}

/**
 * The argv, exposed so a spec reads the contract.
 * @param live a frame leaves as soon as its samples are there. Not with `-fflags nobuffer`: it saves
 *   nothing more, and with it ffmpeg 7.1 loses the first frame, by which the sound is placed in time.
 */
export function buildAacEncoderArgs(input: EncoderInput, live = false): string[] {
  const { encoding, sampleRate, channels } = input
  const shape = encoding === 'ogg' ? [] : ['-ar', String(sampleRate), '-ac', String(channels)]
  return [
    ...['-hide_banner', '-loglevel', 'warning'],
    ...(live ? ['-probesize', '32', '-analyzeduration', '0'] : []),
    ...['-f', encoding, ...shape, '-i', 'pipe:0'],
    ...['-vn', '-ac', '1', '-ar', String(live ? LIVE_AAC_RATE : AAC_OUTPUT_RATE)],
    ...['-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', AAC_OUTPUT_BITRATE],
    ...(live ? ['-threads', '1', '-flush_packets', '1'] : []),
    ...['-f', 'adts', 'pipe:1'],
  ]
}

export interface EncoderExit {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
  /** It was told to stop. */
  readonly requested: boolean
  readonly stderrTail: string
}

export interface AacEncoderChildInput {
  readonly spawn: AudioChildSpawn
  readonly binary: string
  readonly args: readonly string[]
  readonly onBytes: (bytes: Buffer) => void
  readonly onError: (message: string) => void
  readonly onExit: (exit: EncoderExit) => void
}

export interface AacEncoderChild {
  /** `false`: it does not keep up, and this was left out. */
  write(chunk: Buffer): boolean
  stop(): void
}

/** @throws when the child cannot be started. */
export function startAacEncoderChild(input: AacEncoderChildInput): AacEncoderChild {
  const child = input.spawn(input.binary, input.args)
  let stopped = false
  let exited = false
  let stderrTail = ''
  const exit = (code: number | null, signal: NodeJS.Signals | null): void => {
    if (exited) return
    exited = true
    input.onExit({ code, signal, requested: stopped, stderrTail })
  }
  child.stderr?.on('data', (data: Buffer) => {
    stderrTail = `${stderrTail}${data.toString('utf8')}`.slice(-STDERR_TAIL_BYTES)
  })
  child.stdout?.on('data', (data: Buffer) => {
    if (!stopped) input.onBytes(data)
  })
  // A broken pipe: the exit line says why.
  child.stdin?.on('error', () => undefined)
  child.on('error', (err) => input.onError(err.message))
  child.on('exit', exit)
  return {
    write: (chunk) => {
      const { stdin } = child
      if (stopped || exited || stdin === null) return false
      if ((stdin.writableLength ?? 0) > ENCODER_STDIN_CAP_BYTES) return false
      stdin.write(chunk)
      return true
    },
    stop: () => {
      if (stopped) return
      stopped = true
      try {
        child.stdin?.end()
      } catch (err) {
        // Closed already.
        stderrTail = `${stderrTail}${errMsg(err)}`
      }
      child.kill('SIGTERM')
    },
  }
}
