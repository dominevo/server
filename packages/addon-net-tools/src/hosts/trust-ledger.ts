import type {
  NetHost,
  NetHostKeyCheck,
  NetKnownHost,
  NetSshHostKey,
  NetTrustResult,
} from '@dominevo/types'
import type { StateCell } from '../state-cell.js'

/** How long a presented key waits for the operator's confirm. */
export const PENDING_TRUST_TTL_MS = 5 * 60_000

interface PendingPresentation {
  readonly address: string
  readonly port: number
  readonly hostKey: NetSshHostKey
  readonly at: number
}

export interface TrustLedgerDeps {
  readonly knownHosts: StateCell<readonly NetKnownHost[]>
  readonly now: () => number
}

export interface TrustLedger {
  list(): Promise<readonly NetKnownHost[]>
  pinFor(hostId: string): Promise<NetKnownHost | null>
  /** Judge a key a host just presented. `unknown` arms the confirm for exactly that key. */
  judge(host: NetHost, presented: NetSshHostKey): Promise<NetHostKeyCheck>
  /** The operator's confirm. Pins only the key the last `judge` of this host presented. */
  trust(hostId: string, sha256: string): Promise<NetTrustResult>
  forget(hostId: string): Promise<boolean>
}

/**
 * SSH host keys: trust on first use WITH a confirm, then pinned (D1155).
 *
 * - A key is pinned only through `trust`, and only the one this ledger itself
 *   saw the host present — a fingerprint typed from anywhere else is refused.
 * - A pin is never replaced: `trust` over a pin is refused, and a different key
 *   judges as `changed`. There is no "connect anyway"; the one way on is `forget`.
 */
export function createTrustLedger(deps: TrustLedgerDeps): TrustLedger {
  const pending = new Map<string, PendingPresentation>()

  const pinFor = async (hostId: string): Promise<NetKnownHost | null> =>
    (await deps.knownHosts.get()).find((k) => k.hostId === hostId) ?? null

  return {
    list: () => deps.knownHosts.get(),
    pinFor,
    judge: async (host, presented) => {
      const pinned = await pinFor(host.id)
      if (pinned !== null) {
        pending.delete(host.id)
        return pinned.hostKey.sha256 === presented.sha256
          ? { state: 'pinned', pinned }
          : { state: 'changed', pinned, presented }
      }
      pending.set(host.id, {
        address: host.address,
        port: host.terminal.port,
        hostKey: presented,
        at: deps.now(),
      })
      return { state: 'unknown', presented }
    },
    trust: async (hostId, sha256) => {
      if ((await pinFor(hostId)) !== null) return { kind: 'refused', reason: 'already-pinned' }
      const seen = pending.get(hostId)
      if (
        seen === undefined ||
        seen.hostKey.sha256 !== sha256 ||
        deps.now() - seen.at > PENDING_TRUST_TTL_MS
      )
        return { kind: 'refused', reason: 'not-presented' }
      const pinned: NetKnownHost = {
        hostId,
        address: seen.address,
        port: seen.port,
        hostKey: seen.hostKey,
        pinnedAt: deps.now(),
      }
      await deps.knownHosts.update((prev) => [...prev, pinned])
      pending.delete(hostId)
      return { kind: 'pinned', pinned }
    },
    forget: async (hostId) => {
      pending.delete(hostId)
      if ((await pinFor(hostId)) === null) return false
      await deps.knownHosts.update((prev) => prev.filter((k) => k.hostId !== hostId))
      return true
    },
  }
}
