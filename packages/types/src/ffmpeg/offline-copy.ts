/**
 * The argv that makes the files of an offline copy in ONE read of the film: an MP4 whose picture is
 * copied bit for bit, with the chosen sound tracks, and each chosen text subtitle on its own.
 */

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

function videoOutput(video: NonNullable<OfflineCopyJob['video']>): string[] {
  return [
    ...['-map', `0:${String(video.stream)}`, '-c:v', 'copy'],
    ...(video.codec === 'hevc' ? ['-tag:v', 'hvc1'] : []),
    ...video.audio.flatMap((track, at) => [
      ...['-map', `0:${String(track.stream)}`],
      ...(track.convert
        ? [
            `-c:a:${String(at)}`,
            'aac',
            `-b:a:${String(at)}`,
            `${String(AAC_KBPS)}k`,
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
    ...['-i', job.path],
    ...(job.video === null ? [] : videoOutput(job.video)),
    ...job.subtitles.flatMap((track) => [
      ...['-map', `0:${String(track.stream)}`],
      ...['-c:s', track.format === 'ass' ? 'copy' : 'srt'],
      ...['-f', track.format, track.outputPath],
    ]),
  ]
}
