import { execFile } from 'node:child_process'
import { SAMPLE_RATE } from './markers-audio.js'
import type { AudioWindowJob, AudioWindowReader } from './markers.js'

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
