/**
 * What the front says to a client names the FRONT, never the source it relays. A source's DESCRIBE
 * answer carries absolute `rtsp://` URLs (controls, base, RTP-Info) that may hold the source's own
 * address and credentials; every one of them is rewritten to the front's URL before it is sent.
 */

const RTSP_URL = /rtsps?:\/\/[^\s"'<>;,]+/g

/** The URL with any `user:password@` removed, safe to log. */
export function withoutUserinfo(text: string): string {
  return text.replace(/(rtsps?:\/\/)[^/@\s]*@/g, '$1')
}

function pathOnly(url: string): string {
  const cut = url.search(/[?#]/)
  return cut === -1 ? url : url.slice(0, cut)
}

/** One absolute source URL as the client must see it. Unknown hosts keep only their last path segment. */
export function clientUrlOf(url: string, upstreamBase: string, clientBase: string): string {
  const bare = withoutUserinfo(url)
  if (bare.startsWith(upstreamBase)) return `${clientBase}${bare.slice(upstreamBase.length)}`
  const path = pathOnly(bare).replace(/^rtsps?:\/\/[^/]*/, '')
  const segment = path.slice(path.lastIndexOf('/') + 1)
  return segment.length === 0 ? `${clientBase}/` : `${clientBase}/${segment}`
}

/** Every absolute RTSP URL in `text`, rewritten to the front's. */
export function rewriteUrls(text: string, upstreamBase: string, clientBase: string): string {
  return text.replace(RTSP_URL, (url) => clientUrlOf(url, upstreamBase, clientBase))
}
