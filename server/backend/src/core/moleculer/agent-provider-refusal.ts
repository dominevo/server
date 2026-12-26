/**
 * What another node may not PROVIDE (planning#1626, D1267).
 *
 * The hub registers the capabilities a node declares, and calls them. For another node the
 * declaration is only what that node says, so a capability is registered when a manifest the hub
 * itself places on agents gives it to that addon. A sign-in capability and a capability the hub
 * owns are never another node's to provide: whoever answers `user-management` decides who gets in,
 * whoever answers `device-manager` or `sharing` decides what everybody sees. What is refused is
 * taken out of the registration before anything reads it.
 */
import type { RegisteredNativeCap, RegisterNodeParams } from '@dominevo/server/system'
import {
  type CapabilityDefinition,
  deviceManagerCapability,
  serverManagementCapability,
  sharingCapability,
} from '@dominevo/types'
import {
  AGENT_RUNTIME_ADDON_ID,
  agentRuntimeManifestEntry,
} from '../../agent/agent-update-service.js'
import { HUB_OWNED_CAP_NAMES } from '../../api/trpc/server-provided-caps.js'
import type { HubAddonPlacement } from './agent-caller-stamp.js'
import { capKey, isSignInCapability } from './agent-sign-in-grant.js'

/** `reason` in the log line of a declaration that was left out. */
export type AgentProviderRefusal =
  | 'sign-in-provider-is-hub-only'
  | 'hub-owned-capability'
  | 'addon-not-placed-on-agents'
  | 'not-in-its-manifest'

export interface RefusedProvider {
  readonly addonId: string
  readonly capName: string
  readonly reason: AgentProviderRefusal
}

export interface ScreenedRegistration {
  readonly params: RegisterNodeParams
  readonly refused: readonly RefusedProvider[]
}

export type CapabilityScopeOf = (capName: string) => CapabilityDefinition['scope'] | undefined

const HUB_OWNED_KEYS: ReadonlySet<string> = new Set(
  [...HUB_OWNED_CAP_NAMES, deviceManagerCapability.name, sharingCapability.name].map(capKey),
)

/** The agent's own process: no manifest describes it, and its id is not a caller stamp. */
const AGENT_RUNTIME: HubAddonPlacement = {
  addonId: AGENT_RUNTIME_ADDON_ID,
  runnerId: AGENT_RUNTIME_ADDON_ID,
  runsOnAgents: true,
  capabilities: agentRuntimeManifestEntry().capabilities,
}

/**
 * True for a capability the hub owns and every agent also provides, for itself: asked by node id,
 * and never a candidate for the cluster-wide provider.
 */
export function isNodeOwnCapability(capName: string): boolean {
  return capName === serverManagementCapability.name
}

function providerRefusal(
  placements: readonly HubAddonPlacement[],
  addonId: string,
  capName: string,
  isNativeOfDevice: boolean,
): AgentProviderRefusal | null {
  if (isSignInCapability(capName)) return 'sign-in-provider-is-hub-only'
  const ofRuntime = addonId === AGENT_RUNTIME_ADDON_ID && isNodeOwnCapability(capName)
  if (HUB_OWNED_KEYS.has(capKey(capName)) && !ofRuntime) return 'hub-owned-capability'
  // A runner that names itself declares what its addons declare.
  const placed = [AGENT_RUNTIME, ...placements].filter(
    (addon) => addon.runsOnAgents && (addon.addonId === addonId || addon.runnerId === addonId),
  )
  if (placed.length === 0) return 'addon-not-placed-on-agents'
  if (isNativeOfDevice || placed.some((addon) => addon.capabilities.includes(capName))) return null
  return 'not-in-its-manifest'
}

/** The registration without what that node may not provide, and what was left out. */
export function screenAgentProviders(
  params: RegisterNodeParams,
  placements: readonly HubAddonPlacement[],
  scopeOf: CapabilityScopeOf,
): ScreenedRegistration {
  const refusalOfNative = ({
    addonId,
    capName,
  }: RegisteredNativeCap): AgentProviderRefusal | null =>
    // The capabilities of a device are not in the manifest of the addon that drives it.
    providerRefusal(placements, addonId, capName, scopeOf(capName) === 'device')
  const refused: readonly RefusedProvider[] = [
    ...params.addons.flatMap(({ addonId, capabilities }) =>
      capabilities.map((capName) => ({
        addonId,
        capName,
        reason: providerRefusal(placements, addonId, capName, false),
      })),
    ),
    ...(params.nativeCaps ?? []).map((entry) => ({
      addonId: entry.addonId,
      capName: entry.capName,
      reason: refusalOfNative(entry),
    })),
  ].flatMap(({ addonId, capName, reason }) =>
    reason === null ? [] : [{ addonId, capName, reason }],
  )
  if (refused.length === 0) return { params, refused }
  return {
    refused,
    params: {
      ...params,
      addons: params.addons.map((addon) => ({
        ...addon,
        capabilities: addon.capabilities.filter(
          (capName) => providerRefusal(placements, addon.addonId, capName, false) === null,
        ),
      })),
      ...(params.nativeCaps !== undefined
        ? { nativeCaps: params.nativeCaps.filter((entry) => refusalOfNative(entry) === null) }
        : {}),
    },
  }
}
