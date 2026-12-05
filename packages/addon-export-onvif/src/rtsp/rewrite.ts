/**
 * What the front says to a client names the FRONT, never the source it relays. A source's DESCRIBE
 * answer carries absolute `rtsp://` URLs (controls, base, RTP-Info) that may hold the source's own
 * address and credentials; every one of them is rewritten to the front's URL before it is sent, and
 * the front remembers which original resource each of its URLs stands for, so a later request on
 * it reaches the exact upstream path and query.
 */

/** Userinfo is matched first and greedily: a password may hold `;` or `,`, which end a URL otherwise. */
const RTSP_URL = /rtsps?:\/\/(?:[^/@\s"'<>]*@)?[^\s"'<>;,]+/g

/** The URL with any `user:password@` removed, safe to log. */
export function withoutUserinfo(text: string): string {
  return text.replace(/(rtsps?:\/\/)[^/@\s"'<>]*@/g, '$1')
}

function pathOnly(url: string): string {
  const cut = url.search(/[?#]/)
  return cut === -1 ? url : url.slice(0, cut)
}

/** Path and query of a URL: the same resource however its host is spelled. */
function locationOf(url: string): string {
  return url.replace(/^rtsps?:\/\/[^/]*/, '')
}

function withTrailingSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`
}

/** A source that advertises more distinct controls than this is not mapped back past the cap. */
export const MAX_MAPPED_URLS = 256

export class UrlMap {
  /** The front's URL (no query) to the source's original URL (no userinfo, query kept). */
  private readonly originals = new Map<string, string>()
  private originalBase: string | null = null

  constructor(
    private readonly upstreamBase: string,
    private readonly clientBase: string,
    private readonly onFull: () => void = () => undefined,
  ) {}

  /** One absolute source URL as the client must see it. */
  clientUrl(url: string): string {
    const bare = withoutUserinfo(url)
    if (bare.startsWith(this.upstreamBase)) {
      return `${this.clientBase}${bare.slice(this.upstreamBase.length)}`
    }
    const path = pathOnly(bare).replace(/^rtsps?:\/\/[^/]*/, '')
    const segment = path.slice(path.lastIndexOf('/') + 1)
    const stem = `${this.clientBase}/${segment}`
    let front = stem
    for (let n = 2; ; n += 1) {
      const known = this.originals.get(front)
      if (known === undefined || locationOf(known) === locationOf(bare)) break
      front = `${stem}~${n}`
    }
    if (!this.originals.has(front)) {
      if (this.originals.size >= MAX_MAPPED_URLS) {
        this.onFull()
        return stem
      }
      this.originals.set(front, bare)
    }
    return front
  }

  /** Every absolute RTSP URL in `text`, rewritten to the front's. */
  rewrite(text: string): string {
    return text.replace(RTSP_URL, (url) => this.clientUrl(url))
  }

  /**
   * A DESCRIBE body: URLs as in `rewrite`, and the origin and connection addresses (the source's own
   * host) become the front's host. A wildcard `0.0.0.0` connection address is not an address at all.
   */
  rewriteSdp(text: string): string {
    const host = new URL(this.clientBase).hostname.replace(/^\[|\]$/g, '')
    return this.rewrite(text)
      .replace(/^(o=\S+ \S+ \S+ IN IP[46] )\S+/gm, `$1${host}`)
      .replace(/^(c=IN IP[46] )(?!0\.0\.0\.0\b)[^\s/]+/gm, `$1${host}`)
  }

  /** The source's Content-Base: relative controls resolve against it on the source side. */
  base(url: string): string {
    const bare = withoutUserinfo(url)
    if (bare.startsWith(this.upstreamBase)) return this.rewrite(url)
    this.originalBase = withTrailingSlash(pathOnly(bare))
    return `${this.clientBase}/`
  }

  /** The request target on the source side for a client request on `rest` (path and query). */
  upstreamTarget(rest: string): string {
    const known = this.originals.get(`${this.clientBase}${pathOnly(rest)}`)
    if (known !== undefined) return known
    if (this.originalBase !== null && rest.length > 1 && rest.startsWith('/')) {
      return `${this.originalBase}${rest.slice(1)}`
    }
    return `${this.upstreamBase}${rest}`
  }
}
