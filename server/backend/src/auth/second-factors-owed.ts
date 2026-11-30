/**
 * The second factors THIS login owes (D858 / D782): none when the operator
 * listed a trusted network, the request came DIRECTLY from it (never through
 * the tunnel or any proxy - `auth-network-policy.ts`), and the user has factors
 * to skip. Every skip is audited. Shared by the tRPC password / passkey legs
 * and by the hub-served app sign-in page, so the two can never disagree about
 * who owes a factor.
 */
import type { CapabilityRegistry } from '@dominevo/server/system'
import type { MoleculerService } from '../core/moleculer/moleculer.service.js'
import type { AuthNetworkPolicy } from './auth-network-policy.js'
import { userManagementInternal } from './hub-sessions.js'
import { resolvePasskeyProvider } from './passkey-provider.js'
import { collectSecondFactors, type SecondFactor } from './second-factors.js'

export type FactorsOwed = (
  userId: string,
  primary: 'password' | 'passkey',
  req: unknown,
) => Promise<SecondFactor[]>

export interface FactorsOwedDeps {
  readonly registry: CapabilityRegistry | null
  readonly moleculer: MoleculerService | null
  readonly network: AuthNetworkPolicy
}

export function createFactorsOwed(deps: FactorsOwedDeps): FactorsOwed {
  const { registry, moleculer, network } = deps
  const collect = async (
    userId: string,
    primary: 'password' | 'passkey',
  ): Promise<SecondFactor[]> => {
    const userMgmt = registry?.getSingleton('user-management')
    return collectSecondFactors(
      {
        ...(userMgmt && typeof userMgmt.getTotpStatus === 'function'
          ? { getTotpStatus: (input: { userId: string }) => userMgmt.getTotpStatus(input) }
          : {}),
        passkeyProvider: () => resolvePasskeyProvider(registry, moleculer),
      },
      userId,
      primary,
    )
  }
  return async (userId, primary, req) => {
    const factors = await collect(userId, primary)
    if (factors.length === 0) return factors
    const address = network.clientAddress(req)
    if (!network.isTrustedNetworkLogin(address)) return factors
    const internal = registry === null ? null : userManagementInternal(registry)
    if (internal === null) return factors // cannot audit it -> do not skip it
    await internal.audit.record({
      action: 'second-factor-skipped',
      userId,
      ...(address.ip !== null ? { ip: address.ip } : {}),
      detail: { method: primary, factors: factors.join(',') },
    })
    return []
  }
}
