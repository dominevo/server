/**
 * The argv that writes the text subtitles of ONE stretch of a film, every track at once: one read of
 * that stretch, whatever the number of tracks. Times stay the film's own (`-copyts`).
 */

export interface SubtitleExtractTrack {
  /** The stream's index in the file. */
  readonly stream: number
  /** `ass` is copied as it is; any other text codec is written as SRT. */
  readonly format: 'ass' | 'srt'
  readonly outputPath: string
}

export interface SubtitleExtractJob {
  readonly path: string
  /** The picture's index: copied to nowhere, it is what ends the read at `toSec`. */
  readonly videoStream: number
  readonly fromSec: number
  readonly toSec: number
  readonly tracks: readonly SubtitleExtractTrack[]
}

export function buildSubtitleExtractArgv(job: SubtitleExtractJob): string[] {
  const { path, videoStream, fromSec, toSec, tracks } = job
  return [
    '-hide_banner',
    ...['-loglevel', 'error', '-nostdin', '-y'],
    // A file can name others, and addresses, for ffmpeg to open: only files, whatever it says.
    ...['-protocol_whitelist', 'file'],
    ...(fromSec > 0 ? ['-ss', fromSec.toFixed(3)] : []),
    ...['-to', toSec.toFixed(3), '-copyts', '-i', path],
    ...tracks.flatMap((track) => [
      ...['-map', `0:${String(track.stream)}`],
      ...['-c:s', track.format === 'ass' ? 'copy' : 'srt'],
      ...['-f', track.format, track.outputPath],
    ]),
    // A subtitle track is mostly silence: without a stream that always speaks, the read would go on
    // to the next line of text, however far that is.
    ...['-map', `0:${String(videoStream)}`, '-c', 'copy', '-f', 'null', '-'],
  ]
}
