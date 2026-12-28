/**
 * The Matter controller seam.
 *
 * `MatterController` is the interface the rest of the addon depends on. The
 * broker, adoption and device layers never import matter.js. Production uses
 * {@link import('./matter-controller-impl.js').MatterJsController} (`ServerNode`
 * + per-node `interaction.subscribe`). {@link StubMatterController} is the test
 * double: it boots and lists nothing, and throws on commission / commands.
 *
 * IP / on-network commissioning only. BLE (`@matter/nodejs-ble`) is not wired.
 */

import type { CommissionProgress } from './matter-commission-progress.js'
import type { LockSettingAttributeName } from './matter-lock-settings.js'

/** A commissioned Matter node as the addon models it (controller-agnostic). */
export interface MatterNodeSnapshot {
  /** Matter operational node id (stable per fabric). */
  readonly nodeId: string
  /** Vendor / product label when the controller could read Basic Information. */
  readonly label: string
  /**
   * True when the controller has a live session to the node, false when the first
   * contact attempt ended without one, null while that first attempt is still running
   * (unknown is not offline: a measurement that has not answered is null, D393).
   */
  readonly online: boolean | null
  /** One entry per endpoint with the server cluster ids the endpoint exposes. */
  readonly endpoints: readonly MatterEndpointSnapshot[]
}

/** A single endpoint of a node: its index + the server cluster ids present. */
export interface MatterEndpointSnapshot {
  /** Endpoint index within the node (endpoint 0 is the root). */
  readonly endpointId: number
  /** Server cluster ids present on this endpoint (decimal Matter cluster ids). */
  readonly clusterIds: readonly number[]
  /**
   * Device type ids of the Descriptor `deviceTypeList` (e.g. 0x0043 water leak
   * detector). Empty when the controller could not read the Descriptor. They
   * disambiguate clusters shared by several device classes (BooleanState).
   */
  readonly deviceTypeIds?: readonly number[]
  /**
   * `"clusterId:attributeId"` of every recognised attribute the endpoint
   * actually carries (optional attributes such as DoorLock.DoorState exist only
   * on hardware with the matching feature).
   */
  readonly attributes?: readonly string[]
  /** DoorLock FeatureMap carries Unbolting; absent = unknown. */
  readonly lockUnbolting?: boolean
}

/** A single attribute report pushed from a commissioned node. */
export interface MatterAttributeReport {
  /**
   * `read`: the node answered with it (the priming report of a subscription, a refresh), so it
   * says what the value is and not that it changed. `cache`: matter.js kept it on disk from
   * before this process and the node has not confirmed it yet. Absent: the node pushed it on a
   * live subscription, because it changed.
   */
  readonly origin?: 'read' | 'cache'
  readonly nodeId: string
  readonly endpointId: number
  readonly clusterId: number
  readonly attributeId: number
  readonly value: unknown
}

/**
 * A Matter EVENT pushed by a node (DoorLock.LockOperation, Switch.MultiPressComplete…).
 * Distinct from an attribute report: an event is a fact that happened once, not
 * a state that can be re-read.
 */
export interface MatterEventReport {
  /** `read`: replayed by the node when a subscription was opened, not happening now. */
  readonly origin?: 'read'
  readonly nodeId: string
  readonly endpointId: number
  readonly clusterId: number
  readonly eventId: number
  /** Node-global monotonic event number; used to drop a replayed event. */
  readonly eventNumber: number | null
  /** Epoch ms the node stamped the event with, or null when it sent a relative stamp. */
  readonly timestampMs: number | null
  /** The decoded event payload (matter.js camelCase field names). */
  readonly value: unknown
}

/** An outbound cluster command invocation. */
export interface MatterCommandInvocation {
  readonly nodeId: string
  readonly endpointId: number
  readonly clusterId: number
  readonly commandName: string
  readonly args?: Record<string, unknown>
}

/** An attribute write: one attribute of one cluster of one endpoint, by matter.js name. */
export interface MatterAttributeWrite {
  readonly nodeId: string
  readonly endpointId: number
  readonly clusterId: number
  readonly attributeId: number
  /** The matter.js attribute name the write is addressed by. */
  readonly attributeName: LockSettingAttributeName
  readonly value: number | boolean
}

/** One `(endpoint, cluster)` to read in full. */
export interface MatterReadRequest {
  readonly endpointId: number
  readonly clusterId: number
}

/** Result of a commissioning attempt. */
export interface CommissionResult {
  readonly nodeId: string
}

/** What taking a node off the fabric left behind. */
export interface WithdrawResult {
  /** True when the device round trip failed: the device still holds our fabric slot. */
  readonly fabricLeftOnDevice: boolean
}

/** Disposer returned by a subscription. */
export type Unsubscribe = () => void

/**
 * The controller surface the addon consumes. A single fabric per broker entry.
 * All methods are async; the stub throws a clear "native controller not wired"
 * error for the operations that require matter.js.
 */
export interface MatterController {
  /** Boot the controller + load/persist the fabric from `dataDir`. */
  start(): Promise<void>
  /** Tear the controller down (idempotent). Closes subscriptions FIRST. */
  stop(): Promise<void>
  /** Commission a new node from a QR (`MT:...`) or 11-digit manual code. */
  commissionNode(pairingCode: string): Promise<CommissionResult>
  /** The current commissioned-node inventory (PULL reconcile source-of-truth). */
  listNodes(): Promise<readonly MatterNodeSnapshot[]>
  /** A single node snapshot, or null when not commissioned. */
  getNode(nodeId: string): Promise<MatterNodeSnapshot | null>
  /** Subscribe to attribute reports across all nodes. Returns a disposer. */
  subscribe(handler: (report: MatterAttributeReport) => void): Unsubscribe
  /** Subscribe to Matter events across all nodes. Returns a disposer. */
  subscribeEvents(handler: (event: MatterEventReport) => void): Unsubscribe
  /** Invoke a cluster command on an endpoint (outbound control). */
  /** Resolves with the command's response (a command without one answers `undefined`). */
  invokeCommand(invocation: MatterCommandInvocation): Promise<unknown>
  /** Remove (decommission) a node from this fabric. */
  removeNode(nodeId: string): Promise<void>
  /**
   * Take a node off the fabric: a real decommission over the device's session. When that fails
   * the local peer is dropped anyway and the result says the device kept its fabric slot.
   */
  withdrawNode(nodeId: string): Promise<WithdrawResult>
  /**
   * Re-interview a commissioned node: dial it, read its whole structure again (reports flow
   * to the subscribers) and answer the fresh snapshot, or null when the node is not known.
   * Throws when the node cannot be reached.
   */
  reinterviewNode(nodeId: string): Promise<MatterNodeSnapshot | null>
  /**
   * Read whole clusters off a node NOW (a radio round trip). Throws when the node
   * cannot be reached; a cluster the endpoint does not serve returns no report.
   */
  readAttributes(
    nodeId: string,
    requests: readonly MatterReadRequest[],
  ): Promise<readonly MatterAttributeReport[]>
  /**
   * Write one attribute on a node NOW. Throws when the node cannot be reached or refuses the
   * write (a status other than success); never answers success for a write that did not land.
   */
  writeAttribute(write: MatterAttributeWrite): Promise<void>
  /**
   * Ensure every commissioned node has a live attribute subscription.
   * Called on start, after commission, and on the reconcile backstop.
   */
  syncSubscriptions(): Promise<void>
}

/** Thrown by the stub for every operation that needs the real matter.js binding. */
export class MatterControllerNotWiredError extends Error {
  constructor(op: string) {
    super(
      `matter-broker: native matter.js controller not wired (operation "${op}"). ` +
        'Replace StubMatterController with the matter.js CommissioningController binding.',
    )
    this.name = 'MatterControllerNotWiredError'
  }
}

/** Options for constructing a controller. */
export interface MatterControllerOptions {
  /** Absolute path to the addon dataDir where the fabric/storage persists. */
  readonly dataDir: string
  /** Stable broker id (one fabric per broker). */
  readonly brokerId: string
  /** Commissioning phases for the admin UI. The stub ignores this. */
  readonly onCommissionProgress?: (progress: CommissionProgress) => void
  /** Adopted container id for subscription logs. Null until the node is adopted. */
  readonly resolveDeviceId?: (nodeId: string) => number | null
  /** A node's reachability changed (the peer went offline / came back). */
  readonly onNodePresence?: (nodeId: string, online: boolean) => void
}

/**
 * Compiling, fully-typed stub. `start`/`stop`/`subscribe`/`listNodes` are safe
 * no-ops so the addon boots; the fabric-mutating + node-touching operations
 * throw {@link MatterControllerNotWiredError} until matter.js is bound.
 */
export class StubMatterController implements MatterController {
  readonly #handlers: Set<(report: MatterAttributeReport) => void> = new Set()
  readonly #eventHandlers: Set<(event: MatterEventReport) => void> = new Set()
  readonly #options: MatterControllerOptions

  constructor(options: MatterControllerOptions) {
    this.#options = options
  }

  /** The dataDir/brokerId this controller would persist its fabric under. */
  get options(): MatterControllerOptions {
    return this.#options
  }

  async start(): Promise<void> {
    // No-op: the stub has no fabric. Production boots ServerNode from dataDir.
  }

  async stop(): Promise<void> {
    this.#handlers.clear()
    this.#eventHandlers.clear()
  }

  async commissionNode(_pairingCode: string): Promise<CommissionResult> {
    throw new MatterControllerNotWiredError('commissionNode')
  }

  async listNodes(): Promise<readonly MatterNodeSnapshot[]> {
    // No persisted fabric in the stub — an empty inventory is the honest answer.
    return []
  }

  async getNode(_nodeId: string): Promise<MatterNodeSnapshot | null> {
    return null
  }

  subscribe(handler: (report: MatterAttributeReport) => void): Unsubscribe {
    this.#handlers.add(handler)
    return () => {
      this.#handlers.delete(handler)
    }
  }

  subscribeEvents(handler: (event: MatterEventReport) => void): Unsubscribe {
    this.#eventHandlers.add(handler)
    return () => {
      this.#eventHandlers.delete(handler)
    }
  }

  async invokeCommand(_invocation: MatterCommandInvocation): Promise<unknown> {
    throw new MatterControllerNotWiredError('invokeCommand')
  }

  async removeNode(_nodeId: string): Promise<void> {
    throw new MatterControllerNotWiredError('removeNode')
  }

  async withdrawNode(_nodeId: string): Promise<WithdrawResult> {
    throw new MatterControllerNotWiredError('withdrawNode')
  }

  async reinterviewNode(_nodeId: string): Promise<MatterNodeSnapshot | null> {
    throw new MatterControllerNotWiredError('reinterviewNode')
  }

  async readAttributes(
    _nodeId: string,
    _requests: readonly MatterReadRequest[],
  ): Promise<readonly MatterAttributeReport[]> {
    throw new MatterControllerNotWiredError('readAttributes')
  }

  async writeAttribute(_write: MatterAttributeWrite): Promise<void> {
    throw new MatterControllerNotWiredError('writeAttribute')
  }

  async syncSubscriptions(): Promise<void> {
    // No peers in the stub.
  }
}

/**
 * Factory seam (stub default): build a {@link StubMatterController}.
 *
 * The production factory is {@link import('./matter-controller-impl.js')} wired
 * by the integration manager, which has the scoped logger the real
 * `MatterJsController` needs. This stub-returning factory keeps a logger-free
 * construction path for callers/tests that only need the no-op controller; the
 * stub remains the canonical test double.
 */
export function createMatterController(options: MatterControllerOptions): MatterController {
  return new StubMatterController(options)
}
