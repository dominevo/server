/**
 * The playlist of a WHOLE film, written before a second of it is converted: every segment is named,
 * with its real length, and the end is marked. So the player shows the film's own length and its
 * positions are the file's own times. A segment that does not exist yet is made when it is asked for.
 */
import type { MediaTranscodePlan, MediaTranscodeSubtitle } from '@dominevo/types'

export const PLAYLIST_FILE = 'index.m3u8'
/** The picture's own playlist, when `index.m3u8` is a master that names it and the subtitles. */
export const VIDEO_PLAYLIST_FILE = 'video.m3u8'
/** A subtitle rendition is cut into pieces of this length, each read when it is asked for. */
export const SUBTITLE_PIECE_SEC = 60
export const pieceCount = (durationSec: number): number =>
  Math.max(1, Math.ceil(durationSec / SUBTITLE_PIECE_SEC))
const subtitlePlaylistFile = (track: number): string => `sub${String(track)}.m3u8`
export const INIT_FILE = 'init.mp4'

export const segmentFile = (index: number): string => `s${String(index)}.m4s`

/** What a request names, or `null` for anything this addon never wrote in a playlist. */
export type StreamResource =
  | { readonly kind: 'playlist' }
  | { readonly kind: 'init' }
  | { readonly kind: 'segment'; readonly index: number }
  | { readonly kind: 'video' }
  | { readonly kind: 'subtitle-playlist'; readonly track: number }
  | { readonly kind: 'cues'; readonly track: number; readonly piece: number }

const SEGMENT = /^s(0|[1-9]\d{0,5})\.m4s$/
const SUBTITLE_PLAYLIST = /^sub(0|[1-9]\d?)\.m3u8$/
const CUES = /^sub(0|[1-9]\d?)-(0|[1-9]\d{0,4})\.vtt$/

export function parseResource(name: string): StreamResource | null {
  if (name === PLAYLIST_FILE) return { kind: 'playlist' }
  if (name === INIT_FILE) return { kind: 'init' }
  if (name === VIDEO_PLAYLIST_FILE) return { kind: 'video' }
  const rendition = SUBTITLE_PLAYLIST.exec(name)?.[1]
  if (rendition !== undefined) return { kind: 'subtitle-playlist', track: Number(rendition) }
  const [, track, piece] = CUES.exec(name) ?? []
  if (track !== undefined && piece !== undefined)
    return { kind: 'cues', track: Number(track), piece: Number(piece) }
  const index = SEGMENT.exec(name)?.[1]
  return index === undefined ? null : { kind: 'segment', index: Number(index) }
}

/** The addresses are relative: the token stays in the playlist's own path and in no body. */
export function buildFilmPlaylist(startsSec: readonly number[], durationSec: number): string {
  const lengths = startsSec.map((start, i) => (startsSec[i + 1] ?? durationSec) - start)
  return [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    `#EXT-X-TARGETDURATION:${String(Math.ceil(lengths.reduce((a, b) => Math.max(a, b), 1)))}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    '#EXT-X-INDEPENDENT-SEGMENTS',
    `#EXT-X-MAP:URI="${INIT_FILE}"`,
    ...lengths.flatMap((length, i) => [`#EXTINF:${length.toFixed(6)},`, segmentFile(i)]),
    '#EXT-X-ENDLIST',
    '',
  ].join('\n')
}

/**
 * The picture and its subtitle renditions. None is a default: the app chooses, as the person asked.
 * The names come from the library, which strips from a file's own title what a quoted attribute
 * cannot carry.
 */
export function buildMasterPlaylist(
  subtitles: readonly MediaTranscodeSubtitle[],
  bandwidth: number,
  { resolution, videoRange }: Pick<MediaTranscodePlan, 'resolution' | 'videoRange'> = {},
): string {
  // Only what is known for certain: a wrong attribute keeps a player from a film it could play.
  const picture = [
    `BANDWIDTH=${String(bandwidth)}`,
    ...(resolution === undefined
      ? []
      : [`RESOLUTION=${String(resolution.width)}x${String(resolution.height)}`]),
    ...(videoRange === undefined ? [] : [`VIDEO-RANGE=${videoRange}`]),
  ]
  return [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    '#EXT-X-INDEPENDENT-SEGMENTS',
    ...subtitles.map(({ name, language, forced }, track) =>
      [
        '#EXT-X-MEDIA:TYPE=SUBTITLES',
        'GROUP-ID="subs"',
        `NAME="${name}"`,
        ...(language === null ? [] : [`LANGUAGE="${language}"`]),
        'DEFAULT=NO',
        'AUTOSELECT=NO',
        `FORCED=${forced ? 'YES' : 'NO'}`,
        `URI="${subtitlePlaylistFile(track)}"`,
      ].join(','),
    ),
    `#EXT-X-STREAM-INF:${picture.join(',')},SUBTITLES="subs",CLOSED-CAPTIONS=NONE`,
    VIDEO_PLAYLIST_FILE,
    '',
  ].join('\n')
}

/** One rendition over the whole film. */
export function buildSubtitlePlaylist(track: number, durationSec: number): string {
  const lengths = Array.from({ length: pieceCount(durationSec) }, (_, i) =>
    Math.min(SUBTITLE_PIECE_SEC, durationSec - i * SUBTITLE_PIECE_SEC),
  )
  return [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    `#EXT-X-TARGETDURATION:${String(SUBTITLE_PIECE_SEC)}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    ...lengths.flatMap((length, i) => [
      `#EXTINF:${length.toFixed(6)},`,
      `sub${String(track)}-${String(i)}.vtt`,
    ]),
    '#EXT-X-ENDLIST',
    '',
  ].join('\n')
}
