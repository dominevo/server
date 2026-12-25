import { escapeXml } from '../net/xml.js'

export interface DidlItem {
  readonly url: string
  readonly contentType: string
  readonly mediaType: string
  readonly title: string | undefined
  readonly imageUrl: string | undefined
  /** WebVTT addresses; empty unless the renderer takes them. */
  readonly subtitleUrls: readonly string[]
}

/** Seek by byte range, streamed in the foreground: what the hub's file links serve. */
const STREAMED_FILE = 'DLNA.ORG_OP=01;DLNA.ORG_FLAGS=01700000000000000000000000000000'

function itemClass(item: DidlItem): string {
  if (item.contentType.startsWith('audio/')) return 'object.item.audioItem.musicTrack'
  if (item.contentType.startsWith('image/')) return 'object.item.imageItem.photo'
  return item.mediaType === 'movie' ? 'object.item.videoItem.movie' : 'object.item.videoItem'
}

/** The metadata a renderer wants beside the address: many refuse an address that comes alone. */
export function didlFor(item: DidlItem): string {
  const image =
    item.imageUrl === undefined
      ? ''
      : `<upnp:albumArtURI>${escapeXml(item.imageUrl)}</upnp:albumArtURI>`
  const subtitles = item.subtitleUrls
    .map((url) => `<res protocolInfo="http-get:*:text/vtt:*">${escapeXml(url)}</res>`)
    .join('')
  return `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="1"><dc:title>${escapeXml(item.title ?? 'Video')}</dc:title><upnp:class>${itemClass(item)}</upnp:class>${image}<res protocolInfo="http-get:*:${escapeXml(item.contentType)}:${STREAMED_FILE}">${escapeXml(item.url)}</res>${subtitles}</item></DIDL-Lite>`
}
