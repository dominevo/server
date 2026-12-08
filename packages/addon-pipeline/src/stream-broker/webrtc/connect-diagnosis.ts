/**
 * Why a client-offer session could not connect, and whether the client is on
 * the hub's LAN. Pure: every fact is an argument, nothing is read from a
 * socket, so each branch has a spec. `unknown` is a real answer — it is given
 * when the facts are missing or disagree, never guessed.
 */
import type {
  RecentWebrtcConnectFailure,
  WebrtcConnectFailure,
  WebrtcClientNetwork,
  WebrtcConnectCause,
  WebrtcNetworkPosition,
} from '@dominevo/types'

/** One ICE candidate as the session already summarises it. */
export interface DiagnosisCandidate {
  /** `host` | `srflx` | `prflx` | `relay` | `unknown`. */
  readonly type: string
  /** `address:port`. */
  readonly address: string
}

/** The address family/range of one candidate address. */
export type AddressKind =
  | 'mdns'
  | 'private'
  | 'cgnat'
  | 'ula'
  | 'link-local'
  | 'loopback'
  | 'public'
  | 'unknown'

export interface NetworkPosition {
  readonly position: WebrtcNetworkPosition
  /** One short, stable token per fact that counted, for the log line. */
  readonly evidence: readonly string[]
}

export interface CandidateSummaryForLog {
  readonly count: number
  readonly byType: Readonly<Record<string, number>>
  readonly byKind: Readonly<Record<string, number>>
}

export interface ConnectFacts {
  readonly clientNetwork: WebrtcClientNetwork | null
  /** Every candidate the client offered or trickled. */
  readonly clientCandidates: readonly DiagnosisCandidate[]
  /** Candidates the hub advertised. */
  readonly hubCandidates: readonly DiagnosisCandidate[]
  readonly iceServerCount: number
  readonly hasTurn: boolean
  /** Binding requests the hub received from the peer. `null` = not measured. */
  readonly inboundStunRequests: number | null
  readonly iceConnectionState: string
  /** Did DTLS ever reach `connected`? */
  readonly dtlsConnected: boolean
}

export function hostOfCandidateAddress(address: string): string {
  const idx = address.lastIndexOf(':')
  const host = idx > 0 ? address.slice(0, idx) : address
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

function ipv4Octets(host: string): readonly number[] | null {
  const parts = host.split('.')
  if (parts.length !== 4) return null
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number.parseInt(p, 10) : Number.NaN))
  return octets.every((n) => n >= 0 && n <= 255) ? octets : null
}

export function addressKind(host: string): AddressKind {
  const h = host.toLowerCase()
  if (h.endsWith('.local')) return 'mdns'
  if (h.includes(':')) {
    if (h === '::1') return 'loopback'
    if (h.startsWith('fe80:')) return 'link-local'
    if (h.startsWith('fc') || h.startsWith('fd')) return 'ula'
    return 'public'
  }
  const o = ipv4Octets(h)
  if (o === null) return 'unknown'
  const [a, b] = o
  if (a === undefined || b === undefined) return 'unknown'
  if (a === 127) return 'loopback'
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private'
  if (a === 100 && b >= 64 && b <= 127) return 'cgnat'
  if (a === 169 && b === 254) return 'link-local'
  return 'public'
}

export function summarizeForLog(candidates: readonly DiagnosisCandidate[]): CandidateSummaryForLog {
  const byType: Record<string, number> = {}
  const byKind: Record<string, number> = {}
  for (const c of candidates) {
    byType[c.type] = (byType[c.type] ?? 0) + 1
    const kind = addressKind(hostOfCandidateAddress(c.address))
    byKind[kind] = (byKind[kind] ?? 0) + 1
  }
  return { count: candidates.length, byType, byKind }
}

/** First three octets of an IPv4 host, or null. A /24 is the LAN test. */
function subnet24(host: string): string | null {
  const o = ipv4Octets(host)
  return o === null ? null : o.slice(0, 3).join('.')
}

type Vote = 'lan' | 'remote' | null

function requestVote(net: WebrtcClientNetwork | null, evidence: string[]): Vote {
  if (net === null) {
    evidence.push('request:none')
    return null
  }
  evidence.push(`request:${net.via}`, `request-ip:${net.ipClass}`)
  if (net.ipClass === 'lan' || net.ipClass === 'vpn') return 'lan'
  if (net.ipClass === 'remote') return 'remote'
  return null
}

function candidateVote(
  client: readonly DiagnosisCandidate[],
  hub: readonly DiagnosisCandidate[],
  evidence: string[],
): Vote {
  const hubSubnets = new Set<string>()
  for (const c of hub) {
    if (c.type !== 'host') continue
    const host = hostOfCandidateAddress(c.address)
    const net = addressKind(host) === 'private' ? subnet24(host) : null
    if (net !== null) hubSubnets.add(net)
  }
  let mdns = 0
  for (const c of client) {
    if (c.type !== 'host') continue
    const host = hostOfCandidateAddress(c.address)
    const kind = addressKind(host)
    if (kind === 'mdns') mdns += 1
    if (kind === 'private') {
      const net = subnet24(host)
      if (net !== null && hubSubnets.has(net)) {
        evidence.push('candidate:same-subnet-as-hub')
        return 'lan'
      }
    }
    if (kind === 'public' && !host.includes(':')) {
      evidence.push('candidate:public-ipv4-host')
      return 'remote'
    }
  }
  evidence.push(mdns > 0 ? 'candidate:mdns-only' : 'candidate:no-decisive-address')
  return null
}

/**
 * Where is the client? Two independent witnesses — the request's address as
 * the hub saw it, and the client's ICE candidates — and the answer is only
 * `lan` or `remote` when every witness that spoke agrees. A witness that
 * stayed silent (mDNS-hidden candidates, no resolvable address) does not
 * outvote the one that spoke; two that disagree give `unknown`.
 */
export function classifyNetworkPosition(
  clientNetwork: WebrtcClientNetwork | null,
  clientCandidates: readonly DiagnosisCandidate[],
  hubCandidates: readonly DiagnosisCandidate[],
): NetworkPosition {
  const evidence: string[] = []
  const fromRequest = requestVote(clientNetwork, evidence)
  const fromCandidates = candidateVote(clientCandidates, hubCandidates, evidence)
  if (fromRequest !== null && fromCandidates !== null && fromRequest !== fromCandidates) {
    evidence.push('witnesses-disagree')
    return { position: 'unknown', evidence }
  }
  const verdict = fromRequest ?? fromCandidates
  if (verdict === null) {
    evidence.push('no-witness')
    return { position: 'unknown', evidence }
  }
  return { position: verdict, evidence }
}

/** The closed-vocabulary cause of a session that never connected. */
export function classifyConnectCause(
  facts: ConnectFacts,
  position: WebrtcNetworkPosition,
): WebrtcConnectCause {
  if (facts.clientCandidates.length === 0) return 'no-client-candidates'
  const inbound = facts.inboundStunRequests
  if (inbound === null) return 'unknown'
  if (inbound > 0) {
    const iceUp =
      facts.iceConnectionState === 'connected' || facts.iceConnectionState === 'completed'
    if (iceUp && !facts.dtlsConnected) return 'dtls-handshake-failed'
    return 'return-path-blocked'
  }
  if (position === 'remote' && !facts.hasTurn) return 'remote-no-turn'
  if (position === 'lan') return 'lan-udp-blocked'
  return 'udp-blocked'
}

/**
 * Why recently ended sessions never connected, kept for a poller that reads
 * `alive: false` afterwards. Bounded in count and age; an answer older than
 * the TTL is absent even before anything sweeps it.
 */
export class ConnectFailureMemory {
  private readonly kept = new Map<
    string,
    {
      readonly failure: WebrtcConnectFailure
      readonly at: number
      readonly deviceId: number | null
    }
  >()

  constructor(
    private readonly ttlMs: number,
    private readonly max: number,
    private readonly now: () => number = Date.now,
  ) {}

  remember(sessionId: string, failure: WebrtcConnectFailure, deviceId: number | null = null): void {
    const at = this.now()
    for (const [id, entry] of this.kept) {
      if (at - entry.at > this.ttlMs) this.kept.delete(id)
    }
    while (this.kept.size >= this.max) {
      const oldest = this.kept.keys().next()
      if (oldest.done === true) break
      this.kept.delete(oldest.value)
    }
    this.kept.set(sessionId, { failure, at, deviceId })
  }

  read(sessionId: string): WebrtcConnectFailure | null {
    const entry = this.kept.get(sessionId)
    if (entry === undefined) return null
    if (this.now() - entry.at > this.ttlMs) {
      this.kept.delete(sessionId)
      return null
    }
    return entry.failure
  }

  /** What is kept and not expired, newest first, with the camera and when. */
  listRecent(): readonly RecentWebrtcConnectFailure[] {
    const at = this.now()
    return [...this.kept.values()]
      .filter((entry) => at - entry.at <= this.ttlMs)
      .map((entry) => ({ ...entry.failure, deviceId: entry.deviceId, at: entry.at }))
      .sort((a, b) => b.at - a.at)
  }

  /** A session id that is offered again starts clean. */
  forget(sessionId: string): void {
    this.kept.delete(sessionId)
  }
}
