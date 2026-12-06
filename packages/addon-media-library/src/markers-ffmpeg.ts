import { execFile } from 'node:child_process'
import { SAMPLE_RATE } from './markers-audio.js'
import type { AudioWindowJob, AudioWindowReader } from './markers.js'
import {
  FRAME_HEIGHT,
  FRAME_WIDTH,
  type VideoFrame,
  type VideoFrameReader,
  type VideoWindowJob,
} from './markers-video.js'

/** One window of one episode: a few minutes of audio, read in well under this. */
const READ_TIMEOUT_MS = 10 * 60 * 1000
/** Room beyond the expected PCM size (16-bit mono) before the output is refused. */
const OUTPUT_SLACK_BYTES = 1024 * 1024

/** ffmpeg arguments: one window of one audio stream, 8 kHz mono signed 16-bit little-endian PCM on stdout. */
export function audioWindowArgs(job: AudioWindowJob): string[] {
  return [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-threads',
    '1',
    '-ss',
    job.startSec.toFixed(2),
    '-t',
    job.durationSec.toFixed(2),
    '-i',
    `file:${job.inputPath}`,
    '-map',
    `0:a:${job.audioOrdinal}`,
    '-vn',
    '-sn',
    '-ac',
    '1',
    '-ar',
    String(SAMPLE_RATE),
    '-f',
    's16le',
    'pipe:1',
  ]
}

/** Little-endian 16-bit samples of `bytes`; a trailing odd byte is dropped. */
export function samplesOf(bytes: Buffer): Int16Array {
  const count = bytes.length >> 1
  const samples = new Int16Array(count)
  for (let i = 0; i < count; i += 1) samples[i] = bytes.readInt16LE(i * 2)
  return samples
}

/** ffmpeg at the lowest priority (`nice`, where there is one), so reading audio never takes a stream's CPU. */
export function createFfmpegAudioReader(binaryPath: string): AudioWindowReader {
  return (job) =>
    new Promise((done, reject) => {
      const args = audioWindowArgs(job)
      const [command, argv] =
        process.platform === 'win32'
          ? [binaryPath, args]
          : ['nice', ['-n', '19', binaryPath, ...args]]
      execFile(
        command,
        argv,
        {
          timeout: READ_TIMEOUT_MS,
          maxBuffer: Math.ceil(job.durationSec * SAMPLE_RATE * 2) + OUTPUT_SLACK_BYTES,
          encoding: 'buffer',
        },
        (error, stdout, stderr) => {
          if (error === null) done(samplesOf(stdout))
          else
            reject(
              new Error(
                error.killed === true
                  ? 'ffmpeg timed out'
                  : stderr.toString('utf8').slice(0, 300) || error.message,
              ),
            )
        },
      )
    })
}

const VIDEO_READ_TIMEOUT_MS = 20 * 60 * 1000
/** A window never yields more frames than this (a keyframe every second at the very most). */
const MAX_VIDEO_FRAMES = 400

/** ffmpeg arguments: scaled rgb24 frames on stdout, and each frame's time on stderr (`showinfo`). */
export function videoWindowArgs(job: VideoWindowJob): string[] {
  const scale = `scale=${FRAME_WIDTH}:${FRAME_HEIGHT}:flags=area,showinfo`
  const sampling = job.sampling.kind === 'keyframes' ? ['-skip_frame', 'nokey'] : []
  const filter = job.sampling.kind === 'keyframes' ? scale : `fps=${job.sampling.fps},${scale}`
  return [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'info',
    '-threads',
    '1',
    ...sampling,
    '-ss',
    job.startSec.toFixed(2),
    '-t',
    job.durationSec.toFixed(2),
    '-i',
    `file:${job.inputPath}`,
    '-an',
    '-sn',
    '-vf',
    filter,
    '-fps_mode',
    'passthrough',
    '-frames:v',
    String(MAX_VIDEO_FRAMES),
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    'pipe:1',
  ]
}

/** The frames of `stdout` with their times from ffmpeg's `showinfo` lines, seconds from the window start. */
export function framesOf(stdout: Buffer, stderr: string, startSec: number): VideoFrame[] {
  const size = FRAME_WIDTH * FRAME_HEIGHT * 3
  const times = [...stderr.matchAll(/pts_time:\s*(-?[0-9.]+)/g)].map((match) => Number(match[1]))
  const count = Math.min(Math.floor(stdout.length / size), times.length)
  const frames: VideoFrame[] = []
  for (let i = 0; i < count; i += 1)
    frames.push({
      timeSec: startSec + (times[i] ?? 0),
      rgb: stdout.subarray(i * size, (i + 1) * size),
    })
  return frames
}

/** ffmpeg at the lowest priority, like the audio reads. */
export function createFfmpegVideoReader(binaryPath: string): VideoFrameReader {
  return (job) =>
    new Promise((done, reject) => {
      const args = videoWindowArgs(job)
      const [command, argv] =
        process.platform === 'win32'
          ? [binaryPath, args]
          : ['nice', ['-n', '19', binaryPath, ...args]]
      execFile(
        command,
        argv,
        {
          timeout: VIDEO_READ_TIMEOUT_MS,
          maxBuffer: MAX_VIDEO_FRAMES * FRAME_WIDTH * FRAME_HEIGHT * 3 + OUTPUT_SLACK_BYTES,
          encoding: 'buffer',
        },
        (error, stdout, stderr) => {
          if (error === null) done(framesOf(stdout, stderr.toString('latin1'), job.startSec))
          else
            reject(
              new Error(
                error.killed === true
                  ? 'ffmpeg timed out'
                  : stderr.toString('utf8').slice(-300) || error.message,
              ),
            )
        },
      )
    })
}
