/**
 * net-download — what the app decides about a download before any byte moves: whether the file is large
 * enough to ask first, and which mime the phone's share sheet is told.
 */

/** Above this the person is asked first: on a phone the file lands in the app's cache before it is handed on. */
export const LARGE_DOWNLOAD_BYTES = 500 * 1024 * 1024

/** An unknown size is not called large: the host did not say, so there is nothing true to warn about. */
export function isLargeDownload(size: number | null): boolean {
  return size !== null && size > LARGE_DOWNLOAD_BYTES
}

const GENERIC_MIME = 'application/octet-stream'

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  txt: 'text/plain',
  log: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  xml: 'application/xml',
  html: 'text/html',
  pdf: 'application/pdf',
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  flac: 'audio/flac',
}

/** The mime of a file by its extension; a name with none (or only a leading dot) is plain bytes. */
export function mimeOf(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return GENERIC_MIME
  return MIME_BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? GENERIC_MIME
}
