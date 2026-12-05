/**
 * mesh-client — how the app talks to the addon: the `addons.custom` call of the hub with the
 * answers narrowed at the boundary. The actions are the addon's own `meshPageActions`
 * (`@dominevo/types`); the server gates every one of them for admins, so a person who is not one is
 * refused there, whatever this app shows.
 */
import type {
  MeshJoinState,
  MeshNodeDiagnostics,
  MeshPageJoinRequest,
  MeshPageNetwork,
  MeshPageSnapshot,
  MeshRemoveNodeResult,
  MeshRenameNodeResult,
  MeshScanState,
} from '@dominevo/types'

export const Z2M_ADDON_ID = 'provider-zigbee-z2m'

/** The one hub call the app makes (`addons.custom`), as the kit's cap client exposes it. */
export type CustomActionCall = (input: {
  readonly addonId: string
  readonly action: string
  readonly input: Readonly<Record<string, unknown>>
}) => Promise<unknown>

export interface MeshApi {
  readonly networks: () => Promise<readonly MeshPageNetwork[]>
  readonly snapshot: (networkId: string) => Promise<MeshPageSnapshot>
  readonly scanStart: (networkId: string) => Promise<MeshScanState>
  readonly diagnostics: (networkId: string, nodeKey: string) => Promise<MeshNodeDiagnostics>
  readonly openJoin: (networkId: string, request: MeshPageJoinRequest) => Promise<MeshJoinState>
  readonly removeNode: (
    networkId: string,
    nodeKey: string,
    options: { readonly force: boolean; readonly block: boolean },
  ) => Promise<MeshRemoveNodeResult>
  readonly renameNode: (
    networkId: string,
    nodeKey: string,
    name: string,
    alsoExternal: boolean,
  ) => Promise<MeshRenameNodeResult>
}

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** An answer of the wrong shape is an error the screen shows, never a silent empty. */
function expectRecord(raw: unknown, what: string): Readonly<Record<string, unknown>> {
  if (!isRecord(raw)) throw new Error(`${what}: the server answered something unexpected`)
  return raw
}

function need(record: Readonly<Record<string, unknown>>, key: string, what: string): unknown {
  const value = record[key]
  if (value === undefined || value === null) throw new Error(`${what}: "${key}" is missing`)
  return value
}

// The type boundary of this app: the answers below are the addon's own `meshPageActions` outputs
// (`MeshPageSnapshotSchema` and friends in `@dominevo/types`); the structural checks reject a
// reply of another shape before the narrowing.
export function toNetworks(raw: unknown): readonly MeshPageNetwork[] {
  const list = need(expectRecord(raw, 'networks'), 'networks', 'networks')
  if (!Array.isArray(list)) throw new Error('networks: "networks" is not a list')
  return list as readonly MeshPageNetwork[]
}

export function toSnapshot(raw: unknown): MeshPageSnapshot {
  const record = expectRecord(raw, 'snapshot')
  const topology = expectRecord(need(record, 'topology', 'snapshot'), 'snapshot.topology')
  if (!Array.isArray(topology.nodes) || !Array.isArray(topology.links)) {
    throw new Error('snapshot: the topology has no nodes or links')
  }
  expectRecord(need(record, 'features', 'snapshot'), 'snapshot.features')
  expectRecord(need(record, 'join', 'snapshot'), 'snapshot.join')
  expectRecord(need(record, 'scan', 'snapshot'), 'snapshot.scan')
  if (typeof record.serverNow !== 'number') throw new Error('snapshot: "serverNow" is missing')
  return record as MeshPageSnapshot // documented type boundary, checked above
}

export function toScan(raw: unknown): MeshScanState {
  return expectRecord(need(expectRecord(raw, 'scan'), 'scan', 'scan'), 'scan') as MeshScanState // documented type boundary
}

export function toJoin(raw: unknown): MeshJoinState {
  const record = expectRecord(raw, 'join')
  if (typeof record.open !== 'boolean') throw new Error('join: "open" is missing')
  return record as MeshJoinState // documented type boundary, checked above
}

export function toDiagnostics(raw: unknown): MeshNodeDiagnostics {
  return expectRecord(raw, 'diagnostics') as MeshNodeDiagnostics // documented type boundary
}

export function toRemoveResult(raw: unknown): MeshRemoveNodeResult {
  const record = expectRecord(raw, 'remove')
  if (typeof record.removed !== 'boolean') throw new Error('remove: "removed" is missing')
  return record as MeshRemoveNodeResult // documented type boundary, checked above
}

export function toRenameResult(raw: unknown): MeshRenameNodeResult {
  const record = expectRecord(raw, 'rename')
  if (typeof record.renamed !== 'boolean') throw new Error('rename: "renamed" is missing')
  return record as MeshRenameNodeResult // documented type boundary, checked above
}

export function meshApi(call: CustomActionCall): MeshApi {
  const run = (action: string, input: Readonly<Record<string, unknown>>): Promise<unknown> =>
    call({ addonId: Z2M_ADDON_ID, action, input })
  return {
    networks: async () => toNetworks(await run('meshNetworks', {})),
    snapshot: async (networkId) => toSnapshot(await run('meshSnapshot', { networkId })),
    scanStart: async (networkId) => toScan(await run('meshScanStart', { networkId })),
    diagnostics: async (networkId, nodeKey) =>
      toDiagnostics(await run('meshNodeDiagnostics', { networkId, nodeKey })),
    openJoin: async (networkId, request) =>
      toJoin(await run('meshOpenJoin', { networkId, ...request })),
    removeNode: async (networkId, nodeKey, options) =>
      toRemoveResult(await run('meshRemoveNode', { networkId, nodeKey, ...options })),
    renameNode: async (networkId, nodeKey, name, alsoExternal) =>
      toRenameResult(await run('meshRenameNode', { networkId, nodeKey, name, alsoExternal })),
  }
}
