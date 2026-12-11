import type { INetHostsProvider, IScopedLogger } from '@dominevo/types'
import { runConnectionTest } from '../hosts/connection-test.js'
import type { HostRegistry } from '../hosts/host-registry.js'
import type { IdentityVault } from '../hosts/identity-vault.js'
import { offerPorts, offersFromProbe } from '../hosts/offers.js'
import type { TrustLedger } from '../hosts/trust-ledger.js'
import type { ReachPort } from '../reach-port.js'

export interface HostsProviderDeps {
  readonly registry: HostRegistry
  readonly vault: IdentityVault
  readonly ledger: TrustLedger
  readonly reach: ReachPort
  readonly logger: IScopedLogger
}

/** The `net-hosts` provider: the registry, the identities, the pinned keys and the probe. */
export function createHostsProvider(deps: HostsProviderDeps): INetHostsProvider {
  const { registry, vault, ledger, reach, logger } = deps
  return {
    listHosts: () => registry.list(),
    getHost: ({ hostId }) => registry.get(hostId),
    createHost: (input) => registry.create(input),
    updateHost: async ({ hostId, host }) => {
      const before = await registry.get(hostId)
      const after = await registry.update(hostId, host)
      // A pin belongs to the machine at one address and port. Pointing the
      // host somewhere else is an admin edit that drops it; the next check
      // starts trust-on-first-use again for the new machine.
      const dropped =
        before === null || after === null
          ? false
          : before.address !== after.address
            ? await ledger.forgetHost(hostId)
            : before.terminal.port !== after.terminal.port
              ? await ledger.forget(hostId, before.terminal.port)
              : false
      if (dropped)
        logger.warn('net-hosts: pinned host key dropped, the host address or port changed', {
          meta: { hostId },
        })
      return after
    },
    removeHost: async ({ hostId }) => {
      const removed = await registry.remove(hostId)
      if (removed) await ledger.forgetHost(hostId)
      return { removed }
    },
    addShare: ({ hostId, share }) => registry.addShare(hostId, share),
    removeShare: async ({ hostId, shareId }) => ({
      removed: await registry.removeShare(hostId, shareId),
    }),
    listIdentities: () => vault.list(),
    saveIdentity: (input) => vault.save(input),
    removeIdentity: async ({ identityId }) => {
      const hostIds = await registry.hostsUsingIdentity(identityId)
      if (hostIds.length > 0) return { kind: 'in-use', hostIds }
      return (await vault.remove(identityId)) ? { kind: 'removed' } : { kind: 'not-found' }
    },
    checkOffers: async ({ address, reachNodeId }) => ({
      offers: offersFromProbe(await reach.probePorts(reachNodeId, address, offerPorts())),
    }),
    testConnection: async ({ address, port, reachNodeId, identityId, hostId }) => {
      const result = await runConnectionTest(
        {
          reach,
          pinFor: (id, p) => ledger.pinFor(id, p),
          resolveSignIn: (id) => vault.resolve(id),
        },
        { address, port, reachNodeId, identityId, hostId },
      )
      // Outcomes only: never an address' secret, never a sign-in.
      logger.info('net-hosts: connection test', {
        meta: {
          ...(hostId === undefined ? {} : { hostId }),
          outcomes: result.steps.map((step) => `${step.step}:${step.outcome}`).join(' '),
        },
      })
      return result
    },
    listKnownHosts: () => ledger.list(),
    checkHostKey: async ({ hostId, port: asked }) => {
      const host = await registry.get(hostId)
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
    trustHostKey: async ({ hostId, port, sha256 }) => {
      const host = await registry.get(hostId)
      if (host === null) return { kind: 'refused', reason: 'unknown-host' }
      const result = await ledger.trust(hostId, port ?? host.terminal.port, sha256)
      logger.info('net-hosts: host key trust', {
        meta: {
          hostId,
          outcome: result.kind === 'pinned' ? 'pinned' : result.reason,
        },
      })
      return result
    },
    forgetHostKey: async ({ hostId, port }) => {
      const host = await registry.get(hostId)
      const forgotten =
        host === null ? false : await ledger.forget(hostId, port ?? host.terminal.port)
      if (forgotten)
        logger.warn('net-hosts: pinned host key forgotten', {
          meta: { hostId },
        })
      return { forgotten }
    },
  }
}
