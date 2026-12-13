import { createHash } from 'node:crypto'
import { TLSSocket } from 'node:tls'
import { hubCertMatchesPins } from '@dominevo/server/system'
import { Agent, buildConnector, fetch as undicicFetch } from 'undici'

export interface FetchBundleOpts {
  readonly url: string
  readonly token: string
  readonly sha256: string
  readonly bytes: number
  /** The hub's served-leaf fingerprint(s) the hub sent with the source (planning#1170). */
  readonly hubCertSha256?: readonly string[]
  /** Injectable for tests; defaults to global fetch. */
  readonly fetchImpl?: typeof fetch
}

/** Minimal response surface used by fetchBundleFromHub. */
interface ResponseLike {
  readonly ok: boolean
  readonly status: number
  arrayBuffer(): Promise<ArrayBuffer>
}

/** Why a bundle pull was not even attempted: the hub's identity cannot be checked. */
export class HubIdentityUnverifiableError extends Error {
  constructor(reason: string) {
    super(`bundle pull refused: ${reason}`)
    this.name = 'HubIdentityUnverifiableError'
  }
}

/** The peer answered the TLS handshake with a leaf that is not one of the hub's pins. */
export class HubIdentityMismatchError extends Error {
  constructor() {
    super(
      'bundle pull refused: the peer is not the pinned hub (its certificate is not the one the hub sent)',
    )
    this.name = 'HubIdentityMismatchError'
  }
}

/** undici wraps a connector's error as `TypeError: fetch failed` with the real one in `cause`. */
function unwrapPinError(err: unknown): unknown {
  const cause: unknown = err instanceof Error ? err.cause : undefined
  return cause instanceof HubIdentityMismatchError ? cause : err
}

/**
 * An undici connector that completes the TLS handshake and then requires the peer leaf to be one
 * of the hub's pins BEFORE any HTTP byte (so before the bearer) is written. Chain validation is
 * off on purpose: the hub's certificate is self-signed or local-CA and the pin is the check, the
 * same one the node-stream dial makes (`hubCertMatchesPins`).
 */
function pinnedHubConnector(pins: readonly string[]): buildConnector.connector {
  const connect = buildConnector({ rejectUnauthorized: false })
  return (options, callback) => {
    connect(options, (err, socket) => {
      if (err !== null || socket === null) {
        callback(err ?? new Error('no socket'), null)
        return
      }
      const seen =
        socket instanceof TLSSocket ? socket.getPeerX509Certificate()?.fingerprint256 : undefined
      if (!hubCertMatchesPins(seen, pins)) {
        socket.destroy()
        callback(new HubIdentityMismatchError(), null)
        return
      }
      callback(null, socket)
    })
  }
}

/**
 * Stream a staged addon tgz from the hub's one-time-token bundle route and
 * verify integrity (byte count + sha256) before handing it to the installer.
 *
 * An `https` pull is pinned to the hub's served-leaf fingerprint that arrived with the source over
 * the authenticated mesh; with none on record it is refused by name, never made unverified.
 */
export async function fetchBundleFromHub(opts: FetchBundleOpts): Promise<Buffer> {
  const pins = opts.hubCertSha256 ?? []
  // A plain-http source (the hub's LAN HTTP sibling) has no TLS identity to check: unpinned, as before.
  const isHttps = new URL(opts.url).protocol === 'https:'
  if (isHttps && pins.length === 0) {
    throw new HubIdentityUnverifiableError(
      'the hub sent no certificate pin with the bundle source (a hub older than this agent, or one serving no HTTPS leaf)',
    )
  }
  // `accept-encoding: identity` — never let the hub gzip/brotli this binary
  // pull. A Brotli-encoded response made undici's BrotliDecompress abort with
  // "TypeError: terminated", silently breaking the pull. The hub also opts the
  // route out of compression; this is the client-side belt-and-suspenders.
  const authHeader = { Authorization: `Bearer ${opts.token}`, 'accept-encoding': 'identity' }
  let res: ResponseLike
  try {
    res = opts.fetchImpl
      ? await opts.fetchImpl(opts.url, { headers: authHeader })
      : await undicicFetch(opts.url, {
          headers: authHeader,
          dispatcher: isHttps ? new Agent({ connect: pinnedHubConnector(pins) }) : new Agent(),
        })
  } catch (err) {
    throw unwrapPinError(err)
  }
  if (!res.ok) {
    throw new Error(`bundle fetch failed: HTTP ${res.status}`)
  }
  const buffer = Buffer.from(await res.arrayBuffer())
  if (buffer.length !== opts.bytes) {
    throw new Error(`bundle bytes mismatch: expected ${opts.bytes}, got ${buffer.length}`)
  }
  const sha = createHash('sha256').update(buffer).digest('hex')
  if (sha !== opts.sha256) {
    throw new Error(`bundle sha256 mismatch: expected ${opts.sha256}, got ${sha}`)
  }
  return buffer
}
