/**
 * Fetch an image from a URL a person typed, for the artifact store.
 *
 * The URL is untrusted input to the hub's host, so the address policy of the upstream proxy is
 * reused (`judgeTarget`: resolve, judge EVERY address, connect to the one pinned address so a
 * second DNS answer cannot change the destination) with the private ranges refused too. What this
 * adds on top of it: https only, port 443 only, no credentials in the URL, at most three
 * redirects with every hop judged again, 10 s for the whole fetch, a byte cap enforced WHILE the
 * body streams, and `image/*` only. The URL itself is never stored.
 */
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import type { Readable } from 'node:stream'
import { ARTIFACT_MAX_BYTES, type ArtifactRefusal } from '@dominevo/types'
import { judgeTarget, type ResolveHost } from '../../http/upstream-target-policy.js'

export const URL_IMPORT_TIMEOUT_MS = 10_000
export const URL_IMPORT_MAX_REDIRECTS = 3

export interface UrlResponse {
  readonly status: number
  readonly location: string | null
  readonly contentType: string | null
  readonly body: Readable
}

/** Open one https GET to a pinned address. Injected so a spec never touches the network. */
export type OpenUrl = (
  target: { readonly url: URL; readonly address: string },
  signal: AbortSignal,
) => Promise<UrlResponse>

export const openPinnedHttps: OpenUrl = (target, signal) =>
  new Promise((resolve, reject) => {
    const hostname = target.url.hostname.replace(/^\[|\]$/g, '')
    const req = httpsRequest(
      {
        host: target.address,
        port: 443,
        method: 'GET',
        path: `${target.url.pathname}${target.url.search}`,
        headers: { host: target.url.host, accept: 'image/*', 'user-agent': 'dominevo-artifacts' },
        // SNI and certificate verification stay on the ORIGINAL hostname.
        ...(isIP(hostname) === 0 ? { servername: hostname } : {}),
        signal,
      },
      (res) =>
        resolve({
          status: res.statusCode ?? 0,
          location: typeof res.headers.location === 'string' ? res.headers.location : null,
          contentType:
            typeof res.headers['content-type'] === 'string' ? res.headers['content-type'] : null,
          body: res,
        }),
    )
    req.on('error', reject)
    req.end()
  })

export interface UrlImportDeps {
  readonly open?: OpenUrl
  readonly resolve?: ResolveHost
  readonly timeoutMs?: number
}

export type UrlImportOutcome =
  | { readonly ok: true; readonly bytes: Buffer }
  | { readonly ok: false; readonly reason: ArtifactRefusal; readonly detail?: string }

const REDIRECTS = new Set([301, 302, 303, 307, 308])

/** Read a body up to the cap; null once it grows past it (the stream is destroyed). */
async function readCapped(body: Readable): Promise<Buffer | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of body) {
    const piece = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk)
    size += piece.length
    if (size > ARTIFACT_MAX_BYTES) {
      body.destroy()
      return null
    }
    chunks.push(piece)
  }
  return Buffer.concat(chunks)
}

function refused(reason: ArtifactRefusal, detail?: string): UrlImportOutcome {
  return { ok: false, reason, ...(detail !== undefined ? { detail } : {}) }
}

export async function importFromUrl(
  rawUrl: string,
  deps: UrlImportDeps = {},
): Promise<UrlImportOutcome> {
  const open = deps.open ?? openPinnedHttps
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? URL_IMPORT_TIMEOUT_MS)
  try {
    let next = rawUrl
    for (let hop = 0; hop <= URL_IMPORT_MAX_REDIRECTS; hop += 1) {
      let url: URL
      try {
        url = new URL(next)
      } catch {
        return refused('url-invalid')
      }
      if (url.protocol !== 'https:') return refused('url-not-https')
      if (url.username !== '' || url.password !== '') return refused('url-invalid', 'credentials')
      if (url.port !== '' && url.port !== '443') return refused('url-refused-target', 'port')
      const verdict = await judgeTarget(url.href, {
        allowLoopback: false,
        denyPrivate: true,
        ...(deps.resolve !== undefined ? { resolve: deps.resolve } : {}),
      })
      if (!verdict.ok) return refused('url-refused-target', verdict.reason)
      const res = await open({ url, address: verdict.pinnedAddress }, controller.signal)
      if (REDIRECTS.has(res.status) && res.location !== null) {
        res.body.destroy()
        try {
          next = new URL(res.location, url).href
        } catch {
          return refused('url-invalid', 'redirect')
        }
        continue
      }
      if (res.status !== 200) {
        res.body.destroy()
        return refused('url-unreachable', `status ${String(res.status)}`)
      }
      if (res.contentType === null || !res.contentType.toLowerCase().startsWith('image/')) {
        res.body.destroy()
        return refused('url-not-an-image', res.contentType ?? 'no content-type')
      }
      const bytes = await readCapped(res.body)
      return bytes === null ? refused('too-large') : { ok: true, bytes }
    }
    return refused('url-too-many-redirects')
  } catch (err: unknown) {
    return refused('url-unreachable', controller.signal.aborted ? 'timeout' : errorText(err))
  } finally {
    clearTimeout(timer)
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
