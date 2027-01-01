/**
 * The argv that makes the files of an offline copy in ONE read of the film: an MP4 whose picture is
 * copied bit for bit, or made smaller (a rendition, D1347), with the chosen sound tracks, and each
 * chosen text subtitle on its own.
 */
import { type MediaRenditionId, mediaRenditionOf } from '../capabilities/media-renditions.js'
import { buildVideoArgs } from './invocation.js'
import { RENDITION_THREADS, renditionFilter, renditionVideoPlan } from './rendition.js'

export interface OfflineCopyAudio {
  /** The stream's index in the film. */
  readonly stream: number
  /** Converted to stereo AAC; else copied. */
  readonly convert: boolean
  readonly language: string | null
}

export interface OfflineCopyJob {
  readonly path: string
  /** `null`: only the subtitles are made. */
  readonly video: {
    readonly stream: number
    readonly codec: 'h264' | 'hevc'
    /** The smaller picture to make; absent: the picture is copied. Every sound is then stereo AAC. */
    readonly rendition?: MediaRenditionId | undefined
    /** With `rendition`: the source is HDR, and is mapped to SDR. */
    readonly tonemap?: boolean | undefined
    readonly audio: readonly OfflineCopyAudio[]
    readonly outputPath: string
  } | null
  readonly subtitles: readonly {
    readonly stream: number
    readonly format: 'ass' | 'srt'
    readonly outputPath: string
  }[]
}

const AAC_KBPS = 192

type OfflineVideo = NonNullable<OfflineCopyJob['video']>

function pictureOutput(video: OfflineVideo): string[] {
  const map = ['-map', `0:${String(video.stream)}`]
  if (video.rendition === undefined)
    return [...map, '-c:v', 'copy', ...(video.codec === 'hevc' ? ['-tag:v', 'hvc1'] : [])]
  const rendition = mediaRenditionOf(video.rendition)
  const filter = ['-vf', renditionFilter(rendition, video.tonemap === true)]
  return [
    ...map,
    ...filter,
    ...buildVideoArgs(renditionVideoPlan(rendition, 'copy'), filter),
    ...['-threads', String(RENDITION_THREADS.copy.encode)],
  ]
}

/** Before the file: the decoder's threads, only when a picture is decoded at all. */
const decodeWords = (job: OfflineCopyJob): string[] =>
  job.video?.rendition === undefined ? [] : ['-threads', String(RENDITION_THREADS.copy.decode)]

/** After the file: the filters' own pool, which `-threads` does not bound. */
const filterWords = (job: OfflineCopyJob): string[] =>
  job.video?.rendition === undefined
    ? []
    : ['-filter_threads', String(RENDITION_THREADS.copy.filter)]

function videoOutput(video: OfflineVideo): string[] {
  const reduced = video.rendition === undefined ? null : mediaRenditionOf(video.rendition)
  const kbps = reduced === null ? AAC_KBPS : reduced.audioKbps
  return [
    ...pictureOutput(video),
    ...video.audio.flatMap((track, at) => [
      ...['-map', `0:${String(track.stream)}`],
      ...(track.convert || reduced !== null
        ? [
            `-c:a:${String(at)}`,
            'aac',
            `-b:a:${String(at)}`,
            `${String(kbps)}k`,
            `-ac:a:${String(at)}`,
            '2',
            `-ar:a:${String(at)}`,
            '48000',
          ]
        : [`-c:a:${String(at)}`, 'copy']),
    ]),
    // The film's own metadata is left out; the language of each sound track is said again.
    ...['-map_metadata', '-1', '-map_chapters', '-1'],
    ...video.audio.flatMap((track, at) =>
      track.language === null ? [] : [`-metadata:s:a:${String(at)}`, `language=${track.language}`],
    ),
    // Some sounds an MP4 carries are still marked experimental there.
    ...['-strict', '-2', '-movflags', '+faststart', '-f', 'mp4', video.outputPath],
  ]
}

export function buildOfflineCopyArgv(job: OfflineCopyJob): string[] {
  return [
    '-hide_banner',
    ...['-loglevel', 'error', '-nostdin', '-nostats', '-y', '-progress', 'pipe:1'],
    // A file can name others, and addresses, for ffmpeg to open: only files, whatever it says.
    ...['-protocol_whitelist', 'file'],
    ...decodeWords(job),
    ...['-i', job.path],
    ...filterWords(job),
    ...(job.video === null ? [] : videoOutput(job.video)),
    ...job.subtitles.flatMap((track) => [
      ...['-map', `0:${String(track.stream)}`],
      ...['-c:s', track.format === 'ass' ? 'copy' : 'srt'],
      ...['-f', track.format, track.outputPath],
    ]),
  ]
}
