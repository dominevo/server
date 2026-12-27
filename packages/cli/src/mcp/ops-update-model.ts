/**
 * What `ops_update_check` and `ops_update_apply` share: the loose shapes the
 * hub answers with, the cluster read (every node comes from `nodes.topology`,
 * never from a list), the per-node server and wrapper verdicts, and the exact
 * instructions for a wrapper update the MCP never performs.
 *
 * A read that failed is a reason, never "up to date" (D315, D393).
 */
import type { HubClient } from '@dominevo/develop'
import { z } from 'zod'
import { readQuery, type Read } from './ops-hub.js'

export const TopologyNodeSchema = z.looseObject({
  id: z.string(),
  name: z.string().optional(),
  platform: z.string().optional(),
  isHub: z.boolean().optional(),
  isOnline: z.boolean(),
  addons: z.array(z.looseObject({ capabilities: z.array(z.string()) })).optional(),
  /** Agents report it; the hub does not. Absent means "not claimed". */
  capabilitiesRegistered: z.boolean().optional(),
})
export const TopologySchema = z.array(TopologyNodeSchema)
export type TopologyNode = z.infer<typeof TopologyNodeSchema>

export function distinctCaps(node: TopologyNode): number {
  const names = new Set<string>()
  for (const addon of node.addons ?? []) for (const c of addon.capabilities) names.add(c)
  return names.size
}

export function isCapless(node: TopologyNode, count: number): boolean {
  if (!node.isOnline) return false
  return (
    node.capabilitiesRegistered === false ||
    (node.capabilitiesRegistered === undefined && count === 0)
  )
}

const ImageContractShape = z.looseObject({
  state: z.enum(['in-sync', 'behind-patch', 'behind-series', 'ahead', 'unknown']),
  seedVersion: z.string().nullable(),
  imageVersion: z.string().nullable().optional(),
  contractVersion: z.string().nullable(),
  message: z.string().optional(),
})

const WrapperShape = z.looseObject({
  kind: z.enum(['docker', 'electron', 'native', 'contradictory', 'unknown']),
  currentVersion: z.string().nullable().optional(),
})

export const ServerStatusShape = z.looseObject({
  runningVersion: z.string().nullable(),
  installedVersion: z.string().nullable().optional(),
  latestVersion: z.string().nullable().optional(),
  pendingVersion: z.string().nullable().optional(),
  restartRequired: z.boolean().optional(),
  updateAvailable: z.boolean().optional(),
  updateState: z.string().optional(),
  lastCheckedAtMs: z.number().nullable().optional(),
  rolledBack: z
    .looseObject({
      fromVersion: z.string(),
      toVersion: z.string().nullable(),
      reason: z.string(),
    })
    .nullable()
    .optional(),
  imageContract: ImageContractShape.optional(),
  wrapper: WrapperShape.optional(),
})
export type ServerStatus = z.infer<typeof ServerStatusShape>

export const AddonUpdateShape = z.looseObject({
  name: z.string(),
  currentVersion: z.string(),
  latestVersion: z.string(),
  category: z.enum(['addon', 'core']),
  requiresRestart: z.boolean().optional(),
  isSystem: z.boolean(),
  blockedBy: z.array(z.unknown()).optional(),
})
export type AddonUpdate = z.infer<typeof AddonUpdateShape>

export const InstallationsShape = z.looseObject({
  installations: z.array(
    z.looseObject({
      packageName: z.string(),
      nodeId: z.string(),
      isHub: z.boolean(),
      isOnline: z.boolean(),
      version: z.string().nullable(),
      onHub: z.boolean().optional(),
    }),
  ),
  unreachable: z.array(z.looseObject({ nodeId: z.string(), error: z.string() })),
})
export type Installations = z.infer<typeof InstallationsShape>

export const ServerActionShape = z.looseObject({
  accepted: z.boolean().optional(),
  outcome: z
    .enum(['staged', 'restart-scheduled', 'already-current', 'refused', 'failed'])
    .optional(),
  reason: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
  message: z.string().optional(),
  blockers: z.array(z.looseObject({ addonId: z.string(), reason: z.string() })).optional(),
})

// ---------------------------------------------------------------------------
// reads

export function statusInput(node: {
  readonly isHub?: boolean
  readonly id: string
}): { readonly nodeId: string } | undefined {
  return node.isHub === true ? undefined : { nodeId: node.id }
}

export function readTopology(client: HubClient): Promise<Read<readonly TopologyNode[]>> {
  return readQuery(client, 'nodes.topology', undefined, TopologySchema)
}

export function readNodeStatus(
  client: HubClient,
  node: { readonly isHub?: boolean; readonly id: string },
): Promise<Read<ServerStatus>> {
  return readQuery(
    client,
    'serverManagement.getServerPackageStatus',
    statusInput(node),
    ServerStatusShape,
  )
}

export function readInstallations(client: HubClient): Promise<Read<Installations>> {
  return readQuery(client, 'addons.listInstallations', {}, InstallationsShape)
}

// The verdicts are the hub's: one implementation in `@dominevo/types`, shared with `ops_update_check`.
export {
  needsServerUpdate,
  serverVerdict,
  wrapperInstructions,
  wrapperVerdict,
  type ServerVerdict,
  type WrapperKind,
  type WrapperVerdict,
} from '@dominevo/types'

export interface CapState {
  readonly count: number
  readonly capless: boolean
}

export function capState(node: TopologyNode): CapState {
  const count = distinctCaps(node)
  return { count, capless: isCapless(node, count) }
}
