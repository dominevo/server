import { z } from 'zod'
import type { AddonInitResult } from '../interfaces/addon.js'
import { customAction, defineCustomActions } from './custom-actions.js'
import type {
  MeshFeatures,
  MeshJoinState,
  MeshNodeDiagnostics,
  MeshRefreshResult,
  MeshRemoveNodeResult,
  MeshRenameNodeResult,
  MeshTopology,
} from './mesh-schemas.js'
import {
  MeshFeaturesSchema,
  MeshJoinCredentialSchema,
  MeshJoinStateSchema,
  MeshNodeDiagnosticsSchema,
  MeshRefreshResultSchema,
  MeshRemoveNodeResultSchema,
  MeshRenameNodeResultSchema,
  MeshTopologySchema,
} from './mesh-schemas.js'
import { errMsg } from '../utils/err-msg.js'

/**
 * The custom actions of an addon's own network page (a Matter fabric, a Zigbee2MQTT server): the
 * one protocol the shared `AddonMeshPage` of `@dominevo/ui-library` speaks. An addon spreads
 * {@link meshPageActions} into its catalog and answers each from the internals it already has;
 * the page never needs to know which radio it is looking at.
 *
 * A network is addressed by its integration / broker id (`networkId`). A scan is STARTED by one
 * action and READ back from the snapshot: no request waits for a scan to finish (a Zigbee map
 * scan takes minutes on a big mesh).
 */

export const MeshPageNetworkSchema = z.object({
  /** The integration or broker id; what every other action takes as `networkId`. */
  id: z.string().min(1),
  name: z.string(),
  /** Whether the addon holds a live link to the network right now. */
  connected: z.boolean(),
})
export type MeshPageNetwork = z.infer<typeof MeshPageNetworkSchema>

export const MeshPageNetworkRefSchema = z.object({ networkId: z.string().min(1) })
export type MeshPageNetworkRef = z.infer<typeof MeshPageNetworkRefSchema>

/** Where a network scan stands; `running` flips back by itself when the scan settles. */
export const MeshScanStateSchema = z.object({
  running: z.boolean(),
  /** Ms epoch the scan now running (or last run) started; `null` = never scanned since boot. */
  startedAt: z.number().nullable(),
  /** Ms epoch the last scan settled; `null` = none settled yet. */
  finishedAt: z.number().nullable(),
  /** What the last successful scan counted; `null` = none succeeded yet. */
  result: MeshRefreshResultSchema.nullable(),
  /** Why the last scan failed; `null` = it did not (or none ran). */
  error: z.string().nullable(),
})
export type MeshScanState = z.infer<typeof MeshScanStateSchema>

/** Everything the page draws, in one read. */
export const MeshPageSnapshotSchema = z.object({
  topology: MeshTopologySchema,
  features: MeshFeaturesSchema,
  join: MeshJoinStateSchema,
  scan: MeshScanStateSchema,
  /** The server's clock (ms epoch): a countdown is computed against it, never the browser's. */
  serverNow: z.number(),
})
export type MeshPageSnapshot = z.infer<typeof MeshPageSnapshotSchema>

/** The answer of a removal; `removed: false` carries the reason. */
export const MeshPageRemoveNodeResultSchema = MeshRemoveNodeResultSchema

export const MeshPageNodeInputSchema = MeshPageNetworkRefSchema.extend({
  /** `MeshNode.nodeKey` of the node. */
  nodeKey: z.string().min(1),
})

export const MeshPageOpenJoinInputSchema = MeshPageNetworkRefSchema.extend({
  /** Seconds the network accepts new nodes; `0` closes it. */
  durationS: z.number().int().nonnegative(),
  /** Let the node join through this router (only when the network `supportsRouterJoin`). */
  viaDeviceId: z.number().int().nonnegative().optional(),
  /** A secret the joining device is paired with (only a kind the network lists in `credentialKinds`). */
  credential: MeshJoinCredentialSchema.optional(),
})
export type MeshPageOpenJoinInput = z.infer<typeof MeshPageOpenJoinInputSchema>

/** What a network is asked to open: the page input without the network id. */
export type MeshPageJoinRequest = Omit<MeshPageOpenJoinInput, 'networkId'>

export const MeshPageRemoveNodeInputSchema = MeshPageNodeInputSchema.extend({
  force: z.boolean().optional(),
  block: z.boolean().optional(),
})

export const MeshPageRenameNodeInputSchema = MeshPageNodeInputSchema.extend({
  /** The node's new name on the network. */
  name: z.string().trim().min(1),
  /** Also rename it in the external system the network mirrors to (only when `features.externalRename`). */
  alsoExternal: z.boolean().optional(),
})
export type MeshPageRenameNodeInput = z.infer<typeof MeshPageRenameNodeInputSchema>

export const meshPageActions = defineCustomActions({
  /** The networks this addon owns (one per integration / fabric). */
  meshNetworks: customAction(z.object({}), z.object({ networks: z.array(MeshPageNetworkSchema) }), {
    kind: 'query',
    auth: 'admin',
  }),
  /** One network: header facts, nodes and links, what it supports, the join window and the scan state. */
  meshSnapshot: customAction(MeshPageNetworkRefSchema, MeshPageSnapshotSchema, {
    kind: 'query',
    auth: 'admin',
  }),
  /** Start a scan and return at once; the snapshot's `scan` says when it is done. A scan already running is joined, never doubled. */
  meshScanStart: customAction(MeshPageNetworkRefSchema, z.object({ scan: MeshScanStateSchema }), {
    kind: 'mutation',
    auth: 'admin',
  }),
  meshNodeDiagnostics: customAction(MeshPageNodeInputSchema, MeshNodeDiagnosticsSchema, {
    kind: 'query',
    auth: 'admin',
  }),
  /** Open (or, with 0, close) the network for new nodes. Refused where the radio has no join window. */
  meshOpenJoin: customAction(MeshPageOpenJoinInputSchema, MeshJoinStateSchema, {
    kind: 'mutation',
    auth: 'admin',
  }),
  /** `removed: false` carries the reason; never a fake success. */
  meshRemoveNode: customAction(MeshPageRemoveNodeInputSchema, MeshRemoveNodeResultSchema, {
    kind: 'mutation',
    auth: 'admin',
  }),
  /** Rename a node on the network; `renamed: false` carries the reason. Refused where the network cannot rename. */
  meshRenameNode: customAction(MeshPageRenameNodeInputSchema, MeshRenameNodeResultSchema, {
    kind: 'mutation',
    auth: 'admin',
  }),
})
export type MeshPageActions = typeof meshPageActions

/** A mesh page action named a network this addon does not hold: a typed refusal, not a generic failure. */
export class MeshNetworkNotFoundError extends Error {
  readonly code = 'network-not-found'
  constructor(readonly networkId: string) {
    super(`${networkId} is not a network of this addon`)
    this.name = 'MeshNetworkNotFoundError'
  }
}

/** The network cannot rename a node: a typed refusal, not a generic failure. */
export class MeshRenameUnsupportedError extends Error {
  readonly code = 'rename-unsupported'
  constructor(reason: string) {
    super(reason)
    this.name = 'MeshRenameUnsupportedError'
  }
}

/** The radio has no join window (Matter commissions a node from its own flow). */
export class MeshJoinUnsupportedError extends Error {
  readonly code = 'join-unsupported'
  constructor(reason: string) {
    super(reason)
    this.name = 'MeshJoinUnsupportedError'
  }
}

const NEVER_SCANNED: MeshScanState = {
  running: false,
  startedAt: null,
  finishedAt: null,
  result: null,
  error: null,
}

/**
 * Runs scans on behalf of {@link meshPageActions}: `start` returns the state at once and the work
 * settles in the background. One scan per network at a time (a second `start` joins the running
 * one); a failure is recorded in the state, never thrown into a request nobody awaits.
 */
export class MeshScanTracker {
  readonly #states = new Map<string, MeshScanState>()
  readonly #now: () => number
  readonly #onSettled: ((networkId: string, state: MeshScanState) => void) | undefined

  constructor(
    now: () => number = Date.now,
    onSettled?: (networkId: string, state: MeshScanState) => void,
  ) {
    this.#now = now
    this.#onSettled = onSettled
  }

  state(networkId: string): MeshScanState {
    return this.#states.get(networkId) ?? NEVER_SCANNED
  }

  start(
    networkId: string,
    run: () => Promise<z.infer<typeof MeshRefreshResultSchema>>,
  ): MeshScanState {
    const held = this.state(networkId)
    if (held.running) return held
    const running: MeshScanState = {
      running: true,
      startedAt: this.#now(),
      finishedAt: held.finishedAt,
      result: held.result,
      error: null,
    }
    this.#states.set(networkId, running)
    const settle = (next: Partial<MeshScanState>): void => {
      const done: MeshScanState = {
        ...running,
        running: false,
        finishedAt: this.#now(),
        ...next,
      }
      this.#states.set(networkId, done)
      this.#onSettled?.(networkId, done)
    }
    // `run` may throw synchronously or reject: both land in the state.
    void Promise.resolve()
      .then(run)
      .then(
        (result) => settle({ result, error: null }),
        (err: unknown) => settle({ error: errMsg(err) }),
      )
    return running
  }
}

/** What one network of an addon offers the page; each radio fills it from the internals it already has. */
export interface MeshPageNetworkSource {
  topology(): MeshTopology
  features(): MeshFeatures
  joinState(): MeshJoinState
  /** One node's report; refuses a key the network does not list. */
  diagnostics(nodeKey: string): MeshNodeDiagnostics
  /** The scan itself; the page action never awaits it (see {@link MeshScanTracker}). */
  scan(): Promise<MeshRefreshResult>
  openJoin(request: MeshPageJoinRequest): Promise<MeshJoinState>
  remove(nodeKey: string, force: boolean, block: boolean): Promise<MeshRemoveNodeResult>
  /** Rename a node; present only on a network whose `features().supportsRename` is true. */
  rename?(nodeKey: string, name: string, alsoExternal: boolean): Promise<MeshRenameNodeResult>
}

export interface MeshPageSource {
  networks(): Promise<readonly MeshPageNetwork[]>
  /** `null` = the addon holds no such network. */
  network(networkId: string): MeshPageNetworkSource | null | Promise<MeshPageNetworkSource | null>
}

export type MeshPageHandlers = NonNullable<AddonInitResult<MeshPageActions>['actionHandlers']>

/**
 * The handlers of {@link meshPageActions} over one addon's {@link MeshPageSource}. A network the
 * addon does not hold is a {@link MeshNetworkNotFoundError}; `meshScanStart` returns the running
 * state and leaves the scan to the tracker.
 */
export function buildMeshPageHandlers(
  source: MeshPageSource,
  scans: MeshScanTracker,
  now: () => number = Date.now,
): MeshPageHandlers {
  const need = async (networkId: string): Promise<MeshPageNetworkSource> => {
    const network = await source.network(networkId)
    if (network === null) throw new MeshNetworkNotFoundError(networkId)
    return network
  }
  return {
    meshNetworks: async () => ({ networks: [...(await source.networks())] }),
    meshSnapshot: async ({ networkId }) => {
      const network = await need(networkId)
      return {
        topology: network.topology(),
        features: network.features(),
        join: network.joinState(),
        scan: scans.state(networkId),
        serverNow: now(),
      }
    },
    meshScanStart: async ({ networkId }) => {
      const network = await need(networkId)
      return { scan: scans.start(networkId, () => network.scan()) }
    },
    meshNodeDiagnostics: async ({ networkId, nodeKey }) =>
      (await need(networkId)).diagnostics(nodeKey),
    meshOpenJoin: async ({ networkId, ...request }) => {
      const network = await need(networkId)
      if (!network.features().supportsJoin) {
        throw new MeshJoinUnsupportedError('this network has no join window')
      }
      return network.openJoin(request)
    },
    meshRemoveNode: async ({ networkId, nodeKey, force, block }) =>
      (await need(networkId)).remove(nodeKey, force === true, block === true),
    meshRenameNode: async ({ networkId, nodeKey, name, alsoExternal }) => {
      const network = await need(networkId)
      if (network.features().supportsRename !== true || network.rename === undefined) {
        throw new MeshRenameUnsupportedError('this network cannot rename a node')
      }
      // The mirror is offered only where the network says it has one: a flag for a mirror that
      // does not exist is dropped here, never forwarded.
      const mirror = network.features().externalRename !== undefined && alsoExternal === true
      return network.rename(nodeKey, name, mirror)
    },
  }
}
