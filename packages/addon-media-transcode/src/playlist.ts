/**
 * The playlist of a WHOLE film, written before a second of it is converted: every segment is named,
 * with its real length, and the end is marked. So the player shows the film's own length and its
 * positions are the file's own times. A segment that does not exist yet is made when it is asked for.
 */
export const PLAYLIST_FILE = 'index.m3u8'
export const INIT_FILE = 'init.mp4'

export const segmentFile = (index: number): string => `s${String(index)}.m4s`

/** What a request names, or `null` for anything this addon never wrote in a playlist. */
export type StreamResource =
  | { readonly kind: 'playlist' }
  | { readonly kind: 'init' }
  | { readonly kind: 'segment'; readonly index: number }

const SEGMENT = /^s(0|[1-9]\d{0,5})\.m4s$/

export function parseResource(name: string): StreamResource | null {
  if (name === PLAYLIST_FILE) return { kind: 'playlist' }
  if (name === INIT_FILE) return { kind: 'init' }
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
