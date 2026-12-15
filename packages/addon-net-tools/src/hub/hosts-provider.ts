import type { INetHostsProvider, IScopedLogger, NetShellList } from '@dominevo/types'
import { NET_SHARE_PROTOCOLS } from '@dominevo/types'
import { runConnectionTest } from '../hosts/connection-test.js'
import type { HostRegistry } from '../hosts/host-registry.js'
import type { IdentityVault } from '../hosts/identity-vault.js'
import type { TrustLedger } from '../hosts/trust-ledger.js'
import { MAX_TERMINALS, MAX_TERMINALS_PER_HOST, MAX_TERMINALS_PER_USER } from './terminal.js'
import type { ReachPort } from '../reach-port.js'
import { failedStepMeta } from './failed-step-meta.js'

/** The shells the terminal plane holds, as the owner sees them. Absent where no data plane serves one. */
export interface ShellsPort {
  listShells(userId: string): NetShellList
  closeShell(userId: string, sessionId: string): boolean
}

export interface HostsProviderDeps {
  readonly shells?: ShellsPort
  readonly registry: HostRegistry
  readonly vault: IdentityVault
  readonly ledger: TrustLedger
  readonly reach: ReachPort
  readonly logger: IScopedLogger
}

/** A sign-in the caller does not own is refused by name, before anything is written. */
export class IdentityNotOwnedError extends Error {
  constructor() {
    super('identity-not-found: choose one of your own sign-ins')
    this.name = 'IdentityNotOwnedError'
  }
}

/**
 * The `net-hosts` provider: the caller's own registry, identities and pinned keys.
 * Every method names the owner (`caller.userId`) and reaches only that user's records — an
 * administrator's too (D1170). A record of someone else answers as if it did not exist.
 */
export function createHostsProvider(deps: HostsProviderDeps): INetHostsProvider {
  const { registry, vault, ledger, reach, logger, shells } = deps

  const requireOwnIdentity = async (owner: string, identityId: string | null): Promise<void> => {
    if (identityId !== null && !(await vault.owns(owner, identityId)))
      throw new IdentityNotOwnedError()
  }

  return {
    listMyShells: async ({ caller }) =>
      shells?.listShells(caller.userId) ?? {
        shells: [],
        limits: {
          perHost: MAX_TERMINALS_PER_HOST,
          perUser: MAX_TERMINALS_PER_USER,
          hub: MAX_TERMINALS,
        },
        inUse: { user: 0, hub: 0 },
      },
    closeShell: async ({ caller, sessionId }) => ({
      closed: shells?.closeShell(caller.userId, sessionId) ?? false,
    }),
    listHosts: ({ caller }) => registry.list(caller.userId),
    getHost: ({ caller, hostId }) => registry.get(caller.userId, hostId),
    createHost: async ({ caller, ...input }) => {
      await requireOwnIdentity(caller.userId, input.identityId ?? null)
      return registry.create(caller.userId, input)
    },
    updateHost: async ({ caller, hostId, host }) => {
      const owner = caller.userId
      await requireOwnIdentity(owner, host.identityId ?? null)
      const before = await registry.get(owner, hostId)
      const after = await registry.update(owner, hostId, host)
      // A pin belongs to the machine at one address and port. Pointing the
      // host somewhere else drops it; the next check starts trust-on-first-use
      // again for the new machine.
      const dropped =
        before === null || after === null
          ? false
          : before.address !== after.address
            ? await ledger.forgetHost(owner, hostId)
            : before.terminal.port !== after.terminal.port
              ? await ledger.forget(owner, hostId, before.terminal.port)
              : false
      if (dropped)
        logger.warn('net-hosts: pinned host key dropped, the host address or port changed', {
          meta: { hostId },
        })
      return after
    },
    removeHost: async ({ caller, hostId }) => {
      const removed = await registry.remove(caller.userId, hostId)
      if (removed) await ledger.forgetHost(caller.userId, hostId)
      return { removed }
    },
    addShare: async ({ caller, hostId, share }) => {
      await requireOwnIdentity(caller.userId, share.identityId ?? null)
      return registry.addShare(caller.userId, hostId, share)
    },
    updateShare: async ({ caller, hostId, shareId, share }) => {
      await requireOwnIdentity(caller.userId, share.identityId ?? null)
      return registry.updateShare(caller.userId, hostId, shareId, share)
    },
    removeShare: async ({ caller, hostId, shareId }) => ({
      removed: await registry.removeShare(caller.userId, hostId, shareId),
    }),
    listIdentities: ({ caller }) => vault.list(caller.userId),
    saveIdentity: ({ caller, ...input }) => vault.save(caller.userId, input),
    removeIdentity: async ({ caller, identityId }) => {
      const hostIds = await registry.hostsUsingIdentity(caller.userId, identityId)
      if (hostIds.length > 0) return { kind: 'in-use', hostIds }
      return (await vault.remove(caller.userId, identityId))
        ? { kind: 'removed' }
        : { kind: 'not-found' }
    },
    testConnection: async ({
      caller,
      address,
      port,
      reachNodeId,
      identityId,
      hostId,
      protocol,
      shareName,
      smbSigning,
      smbEncryption,
      smbMinDialect,
    }) => {
      const owner = caller.userId
      // A pin or a host of another user is not the caller's to compare against.
      const ownHostId =
        hostId !== undefined && (await registry.get(owner, hostId)) !== null ? hostId : undefined
      const result = await runConnectionTest(
        {
          reach,
          pinFor: (id, p) => ledger.pinFor(owner, id, p),
          resolveSignIn: (id) => vault.resolve(owner, id),
        },
        {
          address,
          port,
          reachNodeId,
          identityId,
          hostId: ownHostId,
          protocol,
          shareName,
          smbSigning,
          smbEncryption,
          smbMinDialect,
        },
      )
      // Outcomes only: never an address' secret, never a sign-in.
      const log = result.steps.some((step) => step.outcome === 'failed') ? logger.warn : logger.info
      log.call(logger, 'net-hosts: connection test', {
        meta: {
          ...(ownHostId === undefined ? {} : { hostId: ownHostId }),
          outcomes: result.steps.map((step) => `${step.step}:${step.outcome}`).join(' '),
          // The failing step's own words (the worker's detail, its NT status or `WORKER_*`): never a sign-in.
          ...failedStepMeta(result.steps),
        },
      })
      return result
    },
    listReachNodes: async ({ caller }) => {
      const nodeIds = new Set<string>(await reach.reachNodes())
      for (const host of await registry.list(caller.userId)) nodeIds.add(host.reachNodeId)
      return Promise.all(
        [...nodeIds].map(async (nodeId) => {
          try {
            const adverts = await reach.shareBackends(nodeId)
            return {
              nodeId,
              known: true,
              protocols: NET_SHARE_PROTOCOLS.filter((p) =>
                adverts.some((a) => a.protocol === p && a.state === 'ready'),
              ),
            }
          } catch (err) {
            // Not answering is not "serves nothing": the form shows it as unknown.
            logger.warn('net-hosts: a reach node could not say what share protocols it serves', {
              tags: { nodeId },
              meta: {
                detail: err instanceof Error ? err.message : String(err),
              },
            })
            return { nodeId, known: false, protocols: [] }
          }
        }),
      )
    },
    listKnownHosts: ({ caller }) => ledger.list(caller.userId),
    checkHostKey: async ({ caller, hostId, port: asked }) => {
      const host = await registry.get(caller.userId, hostId)
      if (host === null) return { state: 'unreachable', detail: 'unknown host' }
      const port = asked ?? host.terminal.port
      const scan = await reach.scanSshHostKey(host.reachNodeId, host.address, port)
      if (scan.kind !== 'presented') return { state: 'unreachable', detail: scan.detail }
      const check = await ledger.judge(host, port, scan.hostKey)
      if (check.state === 'changed')
        logger.error('net-hosts: host key CHANGED, connections to this host are stopped', {
          meta: {
            hostId,
            port,
            pinned: check.pinned.hostKey.sha256,
            presented: check.presented.sha256,
          },
        })
      return check
    },
    trustHostKey: async ({ caller, hostId, port, sha256 }) => {
      const host = await registry.get(caller.userId, hostId)
      if (host === null) return { kind: 'refused', reason: 'unknown-host' }
      const result = await ledger.trust(caller.userId, hostId, port ?? host.terminal.port, sha256)
      logger.info('net-hosts: host key trust', {
        meta: {
          hostId,
          outcome: result.kind === 'pinned' ? 'pinned' : result.reason,
        },
      })
      return result
    },
    forgetHostKey: async ({ caller, hostId, port }) => {
      const host = await registry.get(caller.userId, hostId)
      const forgotten =
        host === null
          ? false
          : await ledger.forget(caller.userId, hostId, port ?? host.terminal.port)
      if (forgotten)
        logger.warn('net-hosts: pinned host key forgotten', {
          meta: { hostId },
        })
      return { forgotten }
    },
  }
}
