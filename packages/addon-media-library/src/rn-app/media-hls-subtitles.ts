/**
 * media-hls-subtitles — the subtitle renditions of the hub's stream: the master playlist names them
 * as the player lists them, and each is cut into pieces of WebVTT read as the picture gets there.
 */
export interface SubtitlePiece {
  readonly url: string
  readonly startMs: number
  readonly endMs: number
}

/** `ref` as a playlist at `base` means it. Written out: a phone's `URL` does not resolve reliably. */
function beside(ref: string, base: string): string {
  if (/^https?:\/\//i.test(ref)) return ref
  const path = base.split('?')[0] ?? base
  if (ref.startsWith('/')) return `${/^https?:\/\/[^/]+/i.exec(path)?.[0] ?? ''}${ref}`
  return `${path.slice(0, path.lastIndexOf('/') + 1)}${ref}`
}

export function renditionPlaylistUrl(master: string, name: string, base: string): string | null {
  for (const line of master.split(/\r?\n/)) {
    if (!line.startsWith('#EXT-X-MEDIA:') || !line.includes('TYPE=SUBTITLES')) continue
    if (/[:,]NAME="([^"]*)"/.exec(line)?.[1] !== name) continue
    const uri = /[:,]URI="([^"]*)"/.exec(line)?.[1]
    return uri === undefined ? null : beside(uri, base)
  }
  return null
}

export function subtitlePieces(playlist: string, base: string): readonly SubtitlePiece[] {
  const pieces: SubtitlePiece[] = []
  let startMs = 0
  let lengthMs: number | null = null
  for (const line of playlist.split(/\r?\n/)) {
    if (line.startsWith('#EXTINF:')) lengthMs = Math.round(Number.parseFloat(line.slice(8)) * 1000)
    else if (line !== '' && !line.startsWith('#') && lengthMs !== null) {
      pieces.push({ url: beside(line, base), startMs, endMs: startMs + lengthMs })
      startMs += lengthMs
      lengthMs = null
    }
  }
  return pieces
}

export function piecesBetween(
  pieces: readonly SubtitlePiece[],
  fromMs: number,
  toMs: number,
): readonly SubtitlePiece[] {
  return pieces.filter((piece) => piece.startMs < toMs && piece.endMs > fromMs)
}
