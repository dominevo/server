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
  readonly owner: string
  readonly address: string
  readonly port: number
  readonly hostKey: NetSshHostKey
  readonly at: number
}

export interface TrustLedgerDeps {
  readonly knownHosts: StateCell<readonly NetKnownHost[]>
  readonly now: () => number
}

/** Every method takes the owner first: a pin is private to the user who confirmed it and never vouches for another's host (D1170). */
export interface TrustLedger {
  list(owner: string): Promise<readonly NetKnownHost[]>
  pinFor(owner: string, hostId: string, port: number): Promise<NetKnownHost | null>
  /** Judge a key a host just presented on `port`. `unknown` arms the confirm for exactly that key. */
  judge(host: NetHost, port: number, presented: NetSshHostKey): Promise<NetHostKeyCheck>
  /** The owner's confirm. Pins only the key the last `judge` of this host and port presented. */
  trust(owner: string, hostId: string, port: number, sha256: string): Promise<NetTrustResult>
  /** Forget the pin of one port. */
  forget(owner: string, hostId: string, port: number): Promise<boolean>
  /** Forget every pin of a host (it was removed, or its address changed). */
  forgetHost(owner: string, hostId: string): Promise<boolean>
}

/**
 * SSH host keys: trust on first use WITH a confirm, then pinned (D1156).
 *
 * - A key is pinned only through `trust`, and only the one this ledger itself
 *   saw the host present — a fingerprint typed from anywhere else is refused.
 * - A pin belongs to one (address, port): another port of the same host is
 *   another server until its own key is confirmed.
 * - A pin is never replaced: `trust` over a pin is refused, and a different key
 *   judges as `changed`. There is no "connect anyway"; the one way on is `forget`.
 */
export function createTrustLedger(deps: TrustLedgerDeps): TrustLedger {
  const pending = new Map<string, PendingPresentation>()

  const slot = (hostId: string, port: number): string => `${hostId}:${port}`
  const pinFor = async (
    owner: string,
    hostId: string,
    port: number,
  ): Promise<NetKnownHost | null> =>
    (await deps.knownHosts.get()).find(
      (k) => k.hostId === hostId && k.port === port && k.ownerUserId === owner,
    ) ?? null

  return {
    list: async (owner) => (await deps.knownHosts.get()).filter((k) => k.ownerUserId === owner),
    pinFor,
    judge: async (host, port, presented) => {
      const pinned = await pinFor(host.ownerUserId, host.id, port)
      if (pinned !== null) {
        pending.delete(slot(host.id, port))
        return pinned.hostKey.sha256 === presented.sha256
          ? { state: 'pinned', pinned }
          : { state: 'changed', pinned, presented }
      }
      pending.set(slot(host.id, port), {
        owner: host.ownerUserId,
        address: host.address,
        port,
        hostKey: presented,
        at: deps.now(),
      })
      return { state: 'unknown', presented }
    },
    trust: async (owner, hostId, port, sha256) => {
      if ((await pinFor(owner, hostId, port)) !== null)
        return { kind: 'refused', reason: 'already-pinned' }
      const seen = pending.get(slot(hostId, port))
      if (
        seen === undefined ||
        seen.owner !== owner ||
        seen.hostKey.sha256 !== sha256 ||
        deps.now() - seen.at > PENDING_TRUST_TTL_MS
      )
        return { kind: 'refused', reason: 'not-presented' }
      const pinned: NetKnownHost = {
        hostId,
        ownerUserId: owner,
        address: seen.address,
        port: seen.port,
        hostKey: seen.hostKey,
        pinnedAt: deps.now(),
      }
      await deps.knownHosts.update((prev) => [...prev, pinned])
      pending.delete(slot(hostId, port))
      return { kind: 'pinned', pinned }
    },
    forget: async (owner, hostId, port) => {
      if ((await pinFor(owner, hostId, port)) === null) return false
      pending.delete(slot(hostId, port))
      await deps.knownHosts.update((prev) =>
        prev.filter((k) => !(k.hostId === hostId && k.port === port && k.ownerUserId === owner)),
      )
      return true
    },
    forgetHost: async (owner, hostId) => {
      for (const [key, seen] of [...pending.entries()])
        if (key.startsWith(`${hostId}:`) && seen.owner === owner) pending.delete(key)
      const mine = (k: NetKnownHost): boolean => k.hostId === hostId && k.ownerUserId === owner
      if (!(await deps.knownHosts.get()).some(mine)) return false
      await deps.knownHosts.update((prev) => prev.filter((k) => !mine(k)))
      return true
    },
  }
}
