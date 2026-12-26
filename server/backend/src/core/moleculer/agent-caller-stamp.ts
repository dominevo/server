/**
 * Which addons another node may speak for (planning#1626, D1267).
 *
 * `records` and the keychain decide who owns a row or a secret by the caller stamp, and a node
 * states both the stamp and the list of addons it runs. So that list proves nothing: the stamp is
 * believed only when the HUB's own manifests place the addon on agents, and the node registered it.
 *
 * A stamp is an addon id or a runner id, and the keychain lets a runner act for every addon it
 * hosts. So a stamp stands for all the addons it could act for, and every one must be placed there.
 */
import type { HubNodeRegistry } from '@dominevo/server/system'
import {
  type AddonDeclaration,
  type AddonPlacement,
  adminUiCapability,
  resolveAddonPlacement,
  resolveRunnerId,
} from '@dominevo/types'
import { AGENT_DECLARED_CAPABILITIES } from '../../agent/agent-declared-capabilities.js'
import { resolveAgentInfraCapabilities } from '../../agent/agent-infra-capabilities.js'
import { planInfraBoot } from '../../agent/infra-boot-plan.js'

/**
 * One addon the hub knows: the runner it lives in, whether an agent may run it, and which
 * capabilities it provides when an agent does.
 */
export interface HubAddonPlacement {
  readonly addonId: string
  readonly runnerId: string
  readonly runsOnAgents: boolean
  readonly capabilities: readonly string[]
}

export type AgentStampRefusal =
  /** `system`, or the `addon:` spelling the owner checks strip: never an addon's own id. */
  | 'reserved-identity'
  /** No manifest on the hub names it, so the hub cannot say where it may run. */
  | 'unknown-to-hub'
  /** The addon, or another addon of the same runner, runs on the hub only. */
  | 'hub-only-addon'
  /** It may run on agents, but this node did not register it. */
  | 'not-registered-by-node'

/** The owner of the hub's own secrets. It is not an addon. */
const SYSTEM_IDENTITY = 'system'
const ADDON_PREFIX = 'addon:'

/**
 * The agent-only addon every agent brings with it. The hub never installs its package
 * (`AGENT_BOOTSTRAP_PACKAGES`), so no manifest on the hub names it.
 */
export const AGENT_BOOTSTRAP_ADDON: HubAddonPlacement = {
  addonId: 'agent-ui',
  runnerId: 'agent-ui',
  runsOnAgents: true,
  capabilities: [adminUiCapability.name],
}

type PlacedDeclaration = Pick<AddonDeclaration, 'id' | 'execution' | 'capabilities'>

const RUNS_ON_AGENTS: ReadonlySet<AddonPlacement> = new Set<AddonPlacement>([
  'any-node',
  'agent-only',
])

/** The capabilities an agent reports for the addons of its own process: no other reaches the hub. */
const REPORTED_BY_AGENT_PROCESS: ReadonlySet<string> = new Set(
  AGENT_DECLARED_CAPABILITIES.map((cap) => cap.name),
)

function capabilityNames({ capabilities }: PlacedDeclaration): readonly string[] {
  return (capabilities ?? []).map((cap) => (typeof cap === 'string' ? cap : cap.name))
}

function placementOf(
  declaration: PlacedDeclaration,
  infra: ReadonlySet<string | null>,
): HubAddonPlacement {
  const placed = RUNS_ON_AGENTS.has(resolveAddonPlacement(declaration))
  const names = capabilityNames(declaration)
  return {
    addonId: declaration.id,
    runnerId: resolveRunnerId(declaration, declaration.id),
    runsOnAgents: placed || infra.has(declaration.id),
    capabilities: placed ? names : names.filter((name) => REPORTED_BY_AGENT_PROCESS.has(name)),
  }
}

/**
 * What the hub's manifests say about agents. Besides the addons placed there, an agent runs in its
 * own process the few that serve its infrastructure; which ones is asked of the plan the agent
 * itself boots from, over the same declarations. `declarations` keeps the load order: builtins first.
 */
export function hubAddonPlacements(
  declarations: readonly PlacedDeclaration[],
): readonly HubAddonPlacement[] {
  const infra = new Set(
    planInfraBoot(
      declarations.map((declaration) => ({
        id: declaration.id,
        capabilities: capabilityNames(declaration),
      })),
      resolveAgentInfraCapabilities({}),
    ).map((step) => step.addonId),
  )
  return [
    AGENT_BOOTSTRAP_ADDON,
    ...declarations.map((declaration) => placementOf(declaration, infra)),
  ]
}

/** Why the hub does not believe that `nodeId` speaks for `callerId`, or `null` when it does. */
export function agentStampRefusal(
  registry: Pick<HubNodeRegistry, 'listNodeIds' | 'getNodeManifest'>,
  placements: readonly HubAddonPlacement[],
  nodeId: string,
  callerId: string,
): AgentStampRefusal | null {
  if (callerId === SYSTEM_IDENTITY || callerId.startsWith(ADDON_PREFIX)) return 'reserved-identity'
  const actsFor = placements.filter(
    (addon) => addon.addonId === callerId || addon.runnerId === callerId,
  )
  if (actsFor.length === 0) return 'unknown-to-hub'
  if (actsFor.some((addon) => !addon.runsOnAgents)) return 'hub-only-addon'
  const nodes = registry.listNodeIds().filter((id) => id === nodeId || id.startsWith(`${nodeId}/`))
  const listed = new Set([callerId, ...actsFor.map((addon) => addon.addonId)])
  const registered =
    nodes.includes(`${nodeId}/${callerId}`) ||
    nodes.some((id) =>
      (registry.getNodeManifest(id) ?? []).some((entry) => listed.has(entry.addonId)),
    )
  return registered ? null : 'not-registered-by-node'
}

/**
 * True for the id of a runner that hosts both addons placed on agents and hub-only ones. An agent
 * runs the first ones under that id, so the stamp is expected from it and still says nothing.
 */
export function isMixedRunner(placements: readonly HubAddonPlacement[], callerId: string): boolean {
  if (placements.some((addon) => addon.addonId === callerId)) return false
  const hosted = placements.filter((addon) => addon.runnerId === callerId)
  return hosted.some((addon) => addon.runsOnAgents) && hosted.some((addon) => !addon.runsOnAgents)
}
