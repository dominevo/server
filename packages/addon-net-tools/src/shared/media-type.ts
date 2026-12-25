/**
 * The only content types a file is served as for display: image, video, audio and PDF. Everything else has
 * none, HTML, SVG and XML above all: served as what they are, they would run in the hub's own origin.
 * `.ts` and `.mts` are source text far more often than video.
 */
const TYPE_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['avif', 'image/avif'],
  ['heic', 'image/heic'],
  ['heif', 'image/heif'],
  ['bmp', 'image/bmp'],
  ['ico', 'image/x-icon'],
  ['tif', 'image/tiff'],
  ['tiff', 'image/tiff'],
  ['mp4', 'video/mp4'],
  ['m4v', 'video/mp4'],
  ['mov', 'video/quicktime'],
  ['webm', 'video/webm'],
  ['mkv', 'video/x-matroska'],
  ['avi', 'video/x-msvideo'],
  ['mpg', 'video/mpeg'],
  ['mpeg', 'video/mpeg'],
  ['ogv', 'video/ogg'],
  ['3gp', 'video/3gpp'],
  ['m2ts', 'video/mp2t'],
  ['mp3', 'audio/mpeg'],
  ['m4a', 'audio/mp4'],
  ['aac', 'audio/aac'],
  ['wav', 'audio/wav'],
  ['flac', 'audio/flac'],
  ['ogg', 'audio/ogg'],
  ['oga', 'audio/ogg'],
  ['opus', 'audio/ogg'],
  ['aif', 'audio/aiff'],
  ['aiff', 'audio/aiff'],
  ['pdf', 'application/pdf'],
])

/** The type a file may be shown as, by its extension; `null`: only ever a download. */
export function viewableTypeOf(name: string): string | null {
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? null : (TYPE_BY_EXTENSION.get(name.slice(dot + 1).toLowerCase()) ?? null)
}
