/**
 * What another node may not PROVIDE (planning#1626, D1267).
 *
 * The hub registers the capabilities a node declares. A provider of a sign-in capability is asked
 * whether a password or a passkey is good, so one on a node somebody else controls decides who gets
 * in. Those capabilities are taken out of a remote node's registration before anything reads it.
 */
import type { RegisterNodeParams } from '@dominevo/server/system'
import { isSignInCapability } from './agent-sign-in-grant.js'

/** `reason` in the log line of a declaration that was left out. */
export const SIGN_IN_PROVIDER_REFUSAL_REASON = 'sign-in-provider-is-hub-only'

export interface RefusedProvider {
  readonly addonId: string
  readonly capName: string
}

export interface ScreenedRegistration {
  readonly params: RegisterNodeParams
  readonly refused: readonly RefusedProvider[]
}

/** The registration without the sign-in capabilities, and what was left out. The rest is untouched. */
export function withoutSignInProviders(params: RegisterNodeParams): ScreenedRegistration {
  const refused: readonly RefusedProvider[] = [
    ...params.addons.flatMap(({ addonId, capabilities }) =>
      capabilities.map((capName) => ({ addonId, capName })),
    ),
    ...(params.nativeCaps ?? []).map(({ addonId, capName }) => ({ addonId, capName })),
  ].filter(({ capName }) => isSignInCapability(capName))
  if (refused.length === 0) return { params, refused }
  return {
    refused,
    params: {
      ...params,
      addons: params.addons.map((addon) => ({
        ...addon,
        capabilities: addon.capabilities.filter((capName) => !isSignInCapability(capName)),
      })),
      ...(params.nativeCaps !== undefined
        ? { nativeCaps: params.nativeCaps.filter(({ capName }) => !isSignInCapability(capName)) }
        : {}),
    },
  }
}
