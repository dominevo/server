import type {
  INetFilesProvider,
  IScopedLogger,
  NetFilesRefusal,
  NetReachSignIn,
  NetReachSshTarget,
} from '@dominevo/types'
import { type HostRegistry, shareIdentityId } from '../hosts/host-registry.js'
import type { IdentityVault } from '../hosts/identity-vault.js'
import { resolveSharePath } from '../hosts/share-path.js'
import type { TrustLedger } from '../hosts/trust-ledger.js'
import type { ReachPort } from '../reach-port.js'

export interface FilesProviderDeps {
  readonly registry: HostRegistry
  readonly vault: IdentityVault
  readonly ledger: TrustLedger
  readonly reach: ReachPort
  readonly logger: IScopedLogger
}

interface SftpRoute {
  readonly kind: 'route'
  readonly reachNodeId: string
  readonly target: NetReachSshTarget
  readonly signIn: NetReachSignIn
  readonly path: string
}

const refuse = (
  reason: Exclude<NetFilesRefusal['reason'], 'host-key-unknown' | 'host-key-changed'>,
  detail: string,
): NetFilesRefusal => ({ kind: 'refused', reason, detail })

/** The `net-files` provider. SFTP only for now; another share kind is refused by name. */
export function createFilesProvider(deps: FilesProviderDeps): INetFilesProvider {
  const { registry, vault, ledger, reach, logger } = deps

  /** Everything a connection needs, or why there will be none. No socket is opened here. */
  const route = async (
    hostId: string,
    shareId: string,
    path: string,
  ): Promise<SftpRoute | NetFilesRefusal> => {
    const host = await registry.get(hostId)
    if (host === null) return refuse('unknown-host', 'no such host')
    const share = host.shares.find((s) => s.id === shareId)
    if (share === undefined) return refuse('unknown-share', 'no such share on this host')
    if (share.kind !== 'sftp')
      return refuse('kind-not-supported', `${share.kind} shares cannot be browsed yet`)
    // The pin comes first: without one nothing is resolved from the keychain.
    const port = share.port ?? host.terminal.port
    const pinned = await ledger.pinFor(host.id)
    // A pin belongs to the (address, port) it was confirmed on. A share on
    // another port may be another server: no key was confirmed there.
    if (pinned === null || pinned.port !== port)
      return { kind: 'refused', reason: 'host-key-unknown' }
    const identityId = shareIdentityId(host, share)
    if (identityId === null) return refuse('no-sign-in', 'the host has no sign-in')
    const resolved = await vault.resolve(identityId)
    if (resolved.kind === 'missing') return refuse('no-sign-in', resolved.detail)
    if (resolved.kind === 'unavailable') return refuse('sign-in-unavailable', resolved.detail)
    return {
      kind: 'route',
      reachNodeId: host.reachNodeId,
      target: {
        address: host.address,
        port,
        pinnedSha256: pinned.hostKey.sha256,
      },
      signIn: resolved.signIn,
      path: resolveSharePath(share.startPath, path),
    }
  }

  const logRefusal = (op: string, hostId: string, refusal: NetFilesRefusal): void => {
    const log = refusal.reason === 'host-key-changed' ? logger.error : logger.warn
    log.call(logger, `net-files: ${op} refused`, {
      meta: { hostId, reason: refusal.reason },
    })
  }

  return {
    list: async ({ hostId, shareId, path }) => {
      const r = await route(hostId, shareId, path)
      const result =
        r.kind === 'route' ? await reach.sftpList(r.reachNodeId, r.target, r.signIn, r.path) : r
      if (result.kind === 'refused') logRefusal('list', hostId, result)
      return result
    },
    offerFile: async ({ hostId, shareId, path }) => {
      const r = await route(hostId, shareId, path)
      if (r.kind !== 'route') {
        logRefusal('offerFile', hostId, r)
        return r
      }
      const result = await reach.sftpOfferFile(r.reachNodeId, r.target, r.signIn, r.path)
      if (result.kind === 'refused') {
        logRefusal('offerFile', hostId, result)
        return result
      }
      return { ...result, reachNodeId: r.reachNodeId }
    },
  }
}
