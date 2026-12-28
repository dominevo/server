/**
 * Real {@link MatterController} backed by matter.js (`@matter/main` +
 * `@matter/nodejs`). ServerNode / ClientNode is the API this controller uses.
 *
 * One `ServerNode` per broker (= one fabric). Storage is matter.js's own
 * files under the addon `dataDir` (`Environment` `storage.path`) — the
 * library-owned exception for fabric root / NOC / node registry, same class
 * as HAP pairing files. Not the keychain.
 *
 * Bound API:
 *   - `ServerNode.create({ environment, id })` — fabric owner.
 *   - `serverNode.peers.commission({ pairingCode, continueCommissioningAfterPase })`.
 *   - `clientNode.interaction.subscribe({ sustain: true })` — attribute reports.
 *   - `clientNode.lifecycle` online / offline — resubscribe.
 *   - endpoint `commandsOf(behaviorId)[name](args)` — outbound commands.
 *
 * BLE commissioning is not wired. IP / on-network share codes only.
 */

import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { ControllerBehavior, Environment, ServerNode } from '@matter/main'
import { errMsg, type IScopedLogger } from '@dominevo/types'
import { describeErrorChain } from './matter-error-chain.js'
import { progressReportingFlow } from './matter-commissioning-flow.js'
import {
  MatterControllerNotWiredError,
  type CommissionResult,
  type MatterAttributeReport,
  type MatterAttributeWrite,
  type MatterCommandInvocation,
  type MatterController,
  type MatterEventReport,
  type MatterControllerOptions,
  type MatterEndpointSnapshot,
  type MatterReadRequest,
  type MatterNodeSnapshot,
  type Unsubscribe,
  type WithdrawResult,
} from './matter-controller.js'
import { readNodeEndpoints, invokeNodeCommand } from './matter-endpoint-introspect.js'
import {
  classifyCommissionError,
  commissionFailureMessage,
  FABRIC_LEFT_ON_DEVICE_HINT,
  type CommissionProgress,
  CommissionFailureCode,
  CommissionPhase,
} from './matter-commission-progress.js'
import { prepareFabricStorage } from './matter-storage-lock.js'
import { readPeerAttributes } from './matter-peer-read.js'
import { writePeerAttribute } from './matter-peer-write.js'
import { toTransportSafe } from './matter-safe-value.js'
import { dialPeer, refreshPeer, subscribableFromPeer } from './matter-peer-subscribe.js'
import { attachMatterJsLogger } from './matter-js-logging.js'
import {
  MatterSubscriptionSupervisor,
  SUBSCRIBE_ATTEMPT_TIMEOUT_MS,
  SUBSCRIPTION_BOOT_STAGGER_MS,
  type MatterAttributePath,
  type MatterSubscribablePeer,
  type MatterSubscriptionHandlers,
} from './matter-subscription.js'

/** A commissioning failure (bad code / device unreachable), distinct from runtime. */
export class MatterCommissioningError extends Error {
  readonly fabricLeftOnDevice: boolean
  constructor(message: string, options?: { cause?: unknown; fabricLeftOnDevice?: boolean }) {
    super(`matter-broker: commissioning failed — ${message}`, options)
    this.name = 'MatterCommissioningError'
    this.fabricLeftOnDevice = options?.fabricLeftOnDevice ?? false
  }
}

/** Put the fabric's controller on random node id assignment (see `useRandomNodeIds`). */
export async function setRandomNodeIds(server: ServerNode): Promise<void> {
  // A plain ServerNode does not support the controller behaviour until it is required.
  server.behaviors.require(ControllerBehavior, { nodeIdAssignment: 'random' })
  await server.act(async (agent) => {
    const controller = await agent.load(ControllerBehavior)
    controller.state.nodeIdAssignment = 'random'
  })
}

/** Fabric handle. Production wraps `ServerNode`; tests pass a recorded peer. */
export interface MatterFabricServer {
  start(): Promise<void>
  close(): Promise<void>
  listPeers(): Iterable<unknown>
  /**
   * Switch the fabric's node id allocation to random ids. Observed: after a restart the
   * sequential allocator proposed ids 1 and 2, already held by restored peers (`Node ID 1 is
   * already commissioned`). Cause: ControllerBehavior reserves a peer address only on
   * `peers.added` and for its own fabrics; `IdentityService.peerAddressInUse` reads only that
   * set. The controller initialises late, so peers restored before it loads are never
   * reserved. Random 64-bit ids sidestep the gap (random mode still checks
   * `peerAddressInUse`). Idempotent; called before every commissioning.
   */
  useRandomNodeIds(): Promise<void>
  commission(input: {
    readonly pairingCode: string
    readonly onPase: () => void
    /** A real commissioning step the device just entered (attestation, network, CASE). */
    readonly onStep: (phase: CommissionPhase) => void
  }): Promise<unknown>
}

/** How long a commissioned node may take to deliver its first full read. */
const DEFAULT_INTERVIEW_TIMEOUT_MS = 90_000
const DEFAULT_INTERVIEW_POLL_MS = 500

export interface MatterJsControllerOptions extends MatterControllerOptions {
  /** Test seam. Production builds a `ServerNode` when this is omitted. */
  readonly openServer?: () => Promise<MatterFabricServer>
  /** Bound on the interview wait after a node joined the fabric (tests shorten it). */
  readonly interviewTimeoutMs?: number
  readonly interviewPollMs?: number
}

/** The minimal dynamic surface we read off a commissioned peer node. */
interface PeerNodeView {
  readonly id: string
  readonly online: boolean | null
  readonly label: string
  readonly rootEndpoint: unknown
}

/** True when `value` is a non-null object (cast-free record narrowing). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * Real matter.js-backed controller. One instance == one fabric (one broker).
 */
export class MatterJsController implements MatterController {
  readonly #options: MatterJsControllerOptions
  readonly #logger: IScopedLogger
  #detachMatterLogger: (() => void) | null = null
  readonly #handlers: Set<(report: MatterAttributeReport) => void> = new Set()
  readonly #eventHandlers: Set<(event: MatterEventReport) => void> = new Set()
  readonly #subscriptions: MatterSubscriptionSupervisor

  #server: MatterFabricServer | null = null
  /** One commissioning at a time: a second one would race the ghost cleanup. */
  #commissioning = false
  #lastStepPhase: CommissionPhase | null = null
  /** Last emitted report per `node:endpoint:cluster:attribute` (change detection). */
  readonly #lastReports: Map<string, MatterAttributeReport> = new Map()
  /**
   * Nodes that answered to the end, with the order of the last such answer: what matter.js holds
   * of them is theirs, as of that answer.
   */
  readonly #answered: Map<string, number> = new Map()
  /** The order of the answer or push each attribute was last heard in, by report key. */
  readonly #heard: Map<string, HeardAttribute> = new Map()
  /** Attributes a node last answered with an error or no value, by report key: held, not confirmed. */
  readonly #refused: Map<string, RefusedAttribute> = new Map()

  constructor(options: MatterJsControllerOptions, logger: IScopedLogger) {
    this.#options = options
    this.#logger = logger
    this.#subscriptions = new MatterSubscriptionSupervisor({
      brokerId: options.brokerId,
      logger,
      bootStaggerMs: SUBSCRIPTION_BOOT_STAGGER_MS,
      resolveDeviceId: options.resolveDeviceId ?? (() => null),
      ...this.#answers(),
      onPresence: (nodeId, online) => {
        options.onNodePresence?.(nodeId, online)
      },
    })
  }

  get options(): MatterControllerOptions {
    return this.#options
  }

  /** Boot the ServerNode fabric, loading/persisting state from `dataDir`. */
  async start(): Promise<void> {
    if (this.#server !== null) return
    this.#detachMatterLogger ??= attachMatterJsLogger(this.#logger)
    const server =
      this.#options.openServer !== undefined
        ? await this.#options.openServer()
        : await this.#openProductionServer()
    this.#server = server
    await server.start()
    this.#logger.info('MatterJsController: ServerNode online', {
      tags: { brokerId: this.#options.brokerId },
    })
    await this.syncSubscriptions()
    // Seed from cached attribute state in case the subscription's first report
    // is still in flight. Missing values are not emitted.
    this.#emitAllReports()
  }

  /** Close subscriptions FIRST, then the ServerNode. */
  async stop(): Promise<void> {
    this.#handlers.clear()
    this.#eventHandlers.clear()
    await this.#subscriptions.stop()
    this.#detachMatterLogger?.()
    this.#detachMatterLogger = null
    const server = this.#server
    this.#server = null
    this.#lastReports.clear()
    this.#answered.clear()
    this.#heard.clear()
    this.#refused.clear()
    if (server === null) return
    try {
      await server.close()
    } catch (err: unknown) {
      this.#logger.warn('MatterJsController: ServerNode close failed', {
        tags: { brokerId: this.#options.brokerId },
        meta: { error: errMsg(err) },
      })
    }
  }

  /**
   * Commission a node from a QR (`MT:…`) or manual pairing code. matter.js
   * decodes either form internally; the addon validated the shape upstream.
   * IP / on-network commissioning only — BLE is not wired (see file header).
   */
  async commissionNode(pairingCode: string): Promise<CommissionResult> {
    const server = this.#requireServer('commissionNode')
    if (this.#commissioning) {
      const reason = 'another commissioning is already in progress on this fabric'
      this.#logger.warn('MatterJsController: commissioning refused', {
        tags: { brokerId: this.#options.brokerId },
        meta: { reason },
      })
      throw new MatterCommissioningError(
        commissionFailureMessage(CommissionFailureCode.Unknown, reason),
      )
    }
    this.#commissioning = true
    this.#lastStepPhase = null
    this.#progress({
      phase: CommissionPhase.Discovering,
      failure: null,
      message: null,
    })
    let joinedNodeId: string | null = null
    let fabricLeftOnDevice = false
    try {
      try {
        await server.useRandomNodeIds()
      } catch (err: unknown) {
        this.#logger.warn('MatterJsController: switching to random node ids failed', {
          tags: { brokerId: this.#options.brokerId },
          meta: { step: 'use-random-node-ids', error: describeErrorChain(err) },
        })
        throw new MatterCommissioningError(
          `node id allocation setup failed: ${describeErrorChain(err)}`,
          { cause: err },
        )
      }
      const node = await server.commission({
        pairingCode,
        onPase: () =>
          this.#progress({
            phase: CommissionPhase.Pase,
            failure: null,
            message: null,
          }),
        onStep: (phase) => this.#stepProgress(phase),
      })
      const view = this.#viewPeer(node)
      if (view === null) {
        throw new MatterCommissioningError('commissioned node exposed no operational id')
      }
      joinedNodeId = view.id
      this.#logger.info('MatterJsController: node commissioned', {
        tags: { brokerId: this.#options.brokerId },
        meta: { nodeId: view.id },
      })
      this.#progress({
        phase: CommissionPhase.Interview,
        failure: null,
        message: null,
      })
      // The node is on the fabric: a failed first subscription must not turn a committed
      // commissioning into a failure by itself. What decides is the interview below.
      try {
        await this.syncSubscriptions()
      } catch (err: unknown) {
        this.#logger.warn(
          'MatterJsController: node commissioned but its first subscription failed',
          {
            tags: { brokerId: this.#options.brokerId },
            meta: { nodeId: view.id, error: describeErrorChain(err) },
          },
        )
      }
      await this.#awaitInterview(view.id)
      this.#emitAllReports()
      return { nodeId: view.id }
    } catch (err: unknown) {
      const reason = describeErrorChain(err)
      this.#logger.warn('MatterJsController: commissioning failed', {
        tags: { brokerId: this.#options.brokerId },
        meta: { error: reason, nodeJoined: joinedNodeId !== null },
      })
      if (joinedNodeId !== null) {
        fabricLeftOnDevice = (await this.withdrawNode(joinedNodeId)).fabricLeftOnDevice
      }
      await this.#purgeGhostPeers()
      this.#failCommission(reason, fabricLeftOnDevice)
      const detail = fabricLeftOnDevice ? `${reason}. ${FABRIC_LEFT_ON_DEVICE_HINT}` : reason
      throw new MatterCommissioningError(
        commissionFailureMessage(classifyCommissionError(reason), detail),
        { cause: err, fabricLeftOnDevice },
      )
    } finally {
      this.#commissioning = false
    }
  }

  /**
   * Take a node off the fabric with a real decommission (RemoveFabric over the device's
   * session). When that fails the error is NOT swallowed: the result says the device still
   * holds our fabric slot, and only then is the local peer dropped so nothing lingers half known.
   */
  async withdrawNode(nodeId: string): Promise<WithdrawResult> {
    const server = this.#requireServer('withdrawNode')
    const peer = this.#rawPeer(server, nodeId)
    if (peer === null) return { fabricLeftOnDevice: false }
    try {
      await this.#decommission(peer)
      this.#logger.info('MatterJsController: node withdrawn from the fabric', {
        tags: { brokerId: this.#options.brokerId },
        meta: { nodeId },
      })
      return { fabricLeftOnDevice: false }
    } catch (err: unknown) {
      this.#logger.warn(
        'MatterJsController: decommission failed, the device keeps its Dominevo fabric slot',
        {
          tags: { brokerId: this.#options.brokerId },
          meta: {
            nodeId,
            error: describeErrorChain(err),
            fabricLeftOnDevice: true,
          },
        },
      )
      await this.#dropPeerLocally(peer, nodeId)
      return { fabricLeftOnDevice: true }
    }
  }

  async #dropPeerLocally(peer: unknown, nodeId: string): Promise<void> {
    const del = isRecord(peer) ? peer['delete'] : undefined
    if (typeof del !== 'function') {
      this.#logger.warn('MatterJsController: peer cannot be dropped locally (no delete method)', {
        tags: { brokerId: this.#options.brokerId },
        meta: { nodeId },
      })
      return
    }
    try {
      await Promise.resolve(Reflect.apply(del, peer, []))
      this.#logger.info('MatterJsController: peer dropped locally after a failed decommission', {
        tags: { brokerId: this.#options.brokerId },
        meta: { nodeId },
      })
    } catch (err: unknown) {
      this.#logger.warn('MatterJsController: local peer drop failed', {
        tags: { brokerId: this.#options.brokerId },
        meta: { nodeId, error: describeErrorChain(err) },
      })
    }
  }

  /**
   * matter.js creates a client node when a commissionable device is DISCOVERED and culls it
   * only after a TTL. One without a peer address never joined the fabric: delete it.
   * Only called while no commissioning is in flight (the guard in `commissionNode`).
   */
  async #purgeGhostPeers(): Promise<void> {
    const server = this.#server
    if (server === null) return
    for (const peer of Array.from(server.listPeers())) {
      if (!isRecord(peer) || peerNodeId(peer) !== null) continue
      const del = peer['delete']
      if (typeof del !== 'function') {
        this.#logger.warn('MatterJsController: ghost peer cannot be deleted (no delete method)', {
          tags: { brokerId: this.#options.brokerId },
        })
        continue
      }
      try {
        await Promise.resolve(Reflect.apply(del, peer, []))
        this.#logger.info(
          'MatterJsController: deleted a ghost peer (discovered, never commissioned)',
          { tags: { brokerId: this.#options.brokerId } },
        )
      } catch (err: unknown) {
        this.#logger.warn('MatterJsController: ghost peer delete failed', {
          tags: { brokerId: this.#options.brokerId },
          meta: { error: describeErrorChain(err) },
        })
      }
    }
  }

  /** Wait until the node's first full read landed: its name and at least one device endpoint. */
  async #awaitInterview(nodeId: string): Promise<void> {
    const timeoutMs = this.#options.interviewTimeoutMs ?? DEFAULT_INTERVIEW_TIMEOUT_MS
    const pollMs = this.#options.interviewPollMs ?? DEFAULT_INTERVIEW_POLL_MS
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const server = this.#server
      const peer = server === null ? null : this.#rawPeer(server, nodeId)
      if (isRecord(peer) && isInterviewed(peer)) return
      if (this.#server === null) throw new Error('controller stopped during the interview')
      if (Date.now() >= deadline) {
        throw new Error(`node ${nodeId} interview did not complete within ${timeoutMs} ms`)
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, pollMs)
        if (typeof timer.unref === 'function') timer.unref()
      })
    }
  }

  /** Pull the live commissioned-node inventory off `serverNode.peers`. */
  async listNodes(): Promise<readonly MatterNodeSnapshot[]> {
    const server = this.#server
    if (server === null) return []
    const out: MatterNodeSnapshot[] = []
    for (const peer of server.listPeers()) {
      const snapshot = this.#snapshot(peer)
      if (snapshot !== null) out.push(snapshot)
    }
    return out
  }

  async syncSubscriptions(): Promise<void> {
    const server = this.#server
    if (server === null) return
    const peers: MatterSubscribablePeer[] = []
    const present = new Set<string>()
    for (const peer of server.listPeers()) {
      const view = this.#viewPeer(peer)
      if (view === null) {
        this.#logger.debug(
          'MatterJsController: peer skipped by the subscription sync (no peer address)',
          { tags: { brokerId: this.#options.brokerId } },
        )
        continue
      }
      present.add(view.id)
      const subscribable = subscribableFromPeer(
        peer,
        view.id,
        this.#logger,
        isRecord(peer) && isInterviewed(peer),
        () => this.#options.resolveDeviceId?.(view.id) ?? null,
      )
      if (subscribable === null) {
        this.#logger.warn('MatterJsController: peer has no attribute subscription', {
          tags: { brokerId: this.#options.brokerId },
          meta: { nodeId: view.id },
        })
        continue
      }
      peers.push(subscribable)
    }
    await this.#subscriptions.sync(peers)
    this.#forgetNodesBut(present)
  }

  async getNode(nodeId: string): Promise<MatterNodeSnapshot | null> {
    const nodes = await this.listNodes()
    return nodes.find((n) => n.nodeId === nodeId) ?? null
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

  #emitEvent(event: MatterEventReport): void {
    for (const handler of this.#eventHandlers) {
      try {
        handler(event)
      } catch (err: unknown) {
        this.#logger.warn('MatterJsController: event handler threw', {
          meta: {
            error: errMsg(err),
            nodeId: event.nodeId,
            endpointId: event.endpointId,
          },
        })
      }
    }
  }

  /** Invoke an outbound cluster command on a commissioned node's endpoint. */
  async invokeCommand(invocation: MatterCommandInvocation): Promise<unknown> {
    const server = this.#requireServer('invokeCommand')
    const peer = this.#findPeer(server, invocation.nodeId)
    if (peer === null) {
      throw new Error(`matter-broker: node ${invocation.nodeId} not commissioned`)
    }
    return invokeNodeCommand({
      rootEndpoint: peer.rootEndpoint,
      endpointId: invocation.endpointId,
      clusterId: invocation.clusterId,
      commandName: invocation.commandName,
      ...(invocation.args !== undefined ? { args: invocation.args } : {}),
    })
  }

  /** Read whole clusters off a commissioned node now. */
  async readAttributes(
    nodeId: string,
    requests: readonly MatterReadRequest[],
  ): Promise<readonly MatterAttributeReport[]> {
    const server = this.#requireServer('readAttributes')
    const peer = this.#rawPeer(server, nodeId)
    if (peer === null) throw new Error(`matter-broker: node ${nodeId} not commissioned`)
    return readPeerAttributes(peer, nodeId, requests)
  }

  /** Write one attribute on a commissioned node now. */
  async writeAttribute(write: MatterAttributeWrite): Promise<void> {
    const server = this.#requireServer('writeAttribute')
    const peer = this.#rawPeer(server, write.nodeId)
    if (peer === null) throw new Error(`matter-broker: node ${write.nodeId} not commissioned`)
    await writePeerAttribute(peer, write)
  }

  /** A real re-interview: dial the node, read all of it again, answer the fresh structure. */
  async reinterviewNode(nodeId: string): Promise<MatterNodeSnapshot | null> {
    const server = this.#requireServer('reinterviewNode')
    const peer = this.#rawPeer(server, nodeId)
    if (!isRecord(peer)) return null
    this.#subscriptions.resetBackoff(nodeId)
    const deviceId = this.#options.resolveDeviceId?.(nodeId) ?? null
    const skipped = (reason: string): void => {
      this.#logger.info('MatterJsController: re-interview could not dial the node', {
        tags: {
          brokerId: this.#options.brokerId,
          ...(deviceId === null ? {} : { deviceId }),
        },
        meta: { nodeId, reason },
      })
    }
    await dialPeer(peer, AbortSignal.timeout(SUBSCRIBE_ATTEMPT_TIMEOUT_MS), skipped)
    await refreshPeer(peer, nodeId, {
      ...this.#answers(),
    })
    return this.#snapshot(peer)
  }

  /** Decommission a node from this fabric (best-effort device round-trip). */
  async removeNode(nodeId: string): Promise<void> {
    const server = this.#requireServer('removeNode')
    const node = this.#rawPeer(server, nodeId)
    if (node === null) return
    try {
      await this.#decommission(node)
    } catch (err: unknown) {
      this.#logger.warn('MatterJsController: decommission failed', {
        tags: { brokerId: this.#options.brokerId },
        meta: { nodeId, error: errMsg(err) },
      })
      throw err
    }
  }

  // ── internals ────────────────────────────────────────────────────────────

  async #openProductionServer(): Promise<MatterFabricServer> {
    const environment = this.#buildEnvironment()
    const lock = {
      fabricDir: join(this.#options.dataDir, this.#options.brokerId),
      brokerId: this.#options.brokerId,
      selfPid: process.pid,
      logger: this.#logger,
    }
    await prepareFabricStorage(lock)
    const server = await ServerNode.create({
      environment,
      id: this.#options.brokerId,
    })
    return {
      start: () => server.start(),
      close: () => server.close(),
      listPeers: () => this.#serverPeers(server),
      useRandomNodeIds: () => setRandomNodeIds(server),
      commission: ({ pairingCode, onPase, onStep }) =>
        server.peers.commission({
          pairingCode,
          commissioningFlowImpl: progressReportingFlow(onStep),
          // Our supervisor owns the one sustained subscription; the library's own
          // auto-subscribe would open a second CASE session per peer.
          autoSubscribe: false,
          continueCommissioningAfterPase: () => {
            onPase()
            return true
          },
        }),
    }
  }

  #buildEnvironment(): Environment {
    // `@matter/main` configures `Environment.default` with the Node.js platform
    // (filesystem/network/storage) on import. Point storage at the addon dataDir
    // and disable matter.js's process-signal handling (the addon runner owns the
    // process lifecycle — matter.js must not install SIGINT/SIGUSR2 handlers).
    const env = Environment.default
    env.vars.set('storage.path', this.#options.dataDir)
    env.vars.set('runtime.signals', false)
    env.vars.set('runtime.exitcode', false)
    return env
  }

  #requireServer(op: string): MatterFabricServer {
    if (this.#server === null) throw new MatterControllerNotWiredError(op)
    return this.#server
  }

  /** Iterate the commissioned peers of a ServerNode (cast-free). */
  #serverPeers(server: ServerNode): Iterable<unknown> {
    const peers: unknown = server.peers
    if (isIterable(peers)) return peers
    return []
  }

  #findPeer(server: MatterFabricServer, nodeId: string): PeerNodeView | null {
    for (const peer of server.listPeers()) {
      const view = this.#viewPeer(peer)
      if (view !== null && view.id === nodeId) return view
    }
    return null
  }

  /** Raw (un-viewed) peer object for operations that call its methods. */
  #rawPeer(server: MatterFabricServer, nodeId: string): unknown {
    for (const peer of server.listPeers()) {
      const view = this.#viewPeer(peer)
      if (view !== null && view.id === nodeId) return peer
    }
    return null
  }

  /** A real commissioning step: reported once per phase even when several steps share it. */
  #stepProgress(phase: CommissionPhase): void {
    if (this.#lastStepPhase === phase) return
    this.#lastStepPhase = phase
    this.#progress({ phase, failure: null, message: null })
  }

  #progress(progress: CommissionProgress): void {
    this.#options.onCommissionProgress?.(progress)
  }

  #failCommission(message: string, fabricLeftOnDevice: boolean): void {
    const failure = classifyCommissionError(message)
    const detail = fabricLeftOnDevice ? `${message}. ${FABRIC_LEFT_ON_DEVICE_HINT}` : message
    this.#progress({
      phase: CommissionPhase.Failed,
      failure,
      message: commissionFailureMessage(failure, detail),
      ...(fabricLeftOnDevice ? { fabricLeftOnDevice: true } : {}),
    })
  }

  /** Reduce a peer to the read-only view the addon models. */
  #viewPeer(peer: unknown): PeerNodeView | null {
    if (!isRecord(peer)) return null
    const id = peerNodeId(peer)
    if (id === null) return null
    return {
      id,
      online: peerOnline(peer) ? true : this.#subscriptions.firstAttemptResolved(id) ? false : null,
      label: peerLabel(peer) ?? `Matter node ${id}`,
      rootEndpoint: peer,
    }
  }

  /** Build a controller-agnostic snapshot of a peer's endpoints + clusters. */
  #snapshot(peer: unknown): MatterNodeSnapshot | null {
    const view = this.#viewPeer(peer)
    if (view === null) return null
    const endpoints: MatterEndpointSnapshot[] = readNodeEndpoints(view.rootEndpoint).map((ep) => ({
      endpointId: ep.number,
      clusterIds: ep.clusterIds,
      deviceTypeIds: ep.deviceTypeIds,
      attributes: ep.attributeKeys,
      ...(ep.lockUnbolting !== undefined ? { lockUnbolting: ep.lockUnbolting } : {}),
    }))
    return {
      nodeId: view.id,
      label: view.label,
      online: view.online,
      endpoints,
    }
  }

  /** Decommission via the peer's own method (name stable across 0.17.x). */
  async #decommission(peer: unknown): Promise<void> {
    if (!isRecord(peer)) return
    const fn = peer['decommission']
    // No local `delete` fallback: a node that was not decommissioned over its session still
    // holds our fabric, and the caller has to say so.
    if (typeof fn !== 'function') throw new Error('the peer has no decommission method')
    await Promise.resolve(Reflect.apply(fn, peer, []))
  }

  /** What every request for a node's values delivers to: the subscription and a refresh alike. */
  #answers(): Required<MatterSubscriptionHandlers> {
    return {
      onReport: (report, order) => {
        const key = reportKey(report)
        const { nodeId, endpointId, clusterId, attributeId } = report
        if ((this.#heard.get(key)?.order ?? 0) > order) {
          this.#logger.debug('Matter value dropped: a newer one arrived after it was asked for', {
            tags: this.#nodeTags(nodeId),
            meta: { nodeId, endpointId, clusterId, attributeId },
          })
          return
        }
        this.#heard.set(key, { nodeId, order })
        this.#refused.delete(key)
        this.#emitIfChanged(report)
      },
      onEvent: (event) => this.#emitEvent(event),
      onAnswered: (nodeId, order) => {
        this.#answered.set(nodeId, order)
        this.#emitHeld(nodeId)
      },
      onRefused: (path) => {
        this.#refused.set(reportKey(path), { ...path, held: this.#heldValue(path) })
        this.#logger.debug('Matter attribute answered without a value: the held one stands', {
          tags: this.#nodeTags(path.nodeId),
          meta: { ...path },
        })
      },
    }
  }

  #nodeTags(nodeId: string): { brokerId: string; deviceId?: number } {
    const deviceId = this.#options.resolveDeviceId?.(nodeId) ?? null
    return { brokerId: this.#options.brokerId, ...(deviceId === null ? {} : { deviceId }) }
  }

  /** What matter.js holds of one attribute now; `undefined` when it holds nothing. */
  #heldValue(path: MatterAttributePath): unknown {
    const server = this.#server
    const view = this.#viewPeer(server === null ? null : this.#rawPeer(server, path.nodeId))
    if (view === null) return undefined
    const held = readNodeEndpoints(view.rootEndpoint)
      .find((ep) => ep.number === path.endpointId)
      ?.attributes.find(
        (attr) => attr.clusterId === path.clusterId && attr.attributeId === path.attributeId,
      )
    return toTransportSafe(held?.value)
  }

  /** Emit what matter.js holds of every peer, where it differs from what was emitted. */
  #emitAllReports(): void {
    for (const peer of this.#server?.listPeers() ?? []) {
      const view = this.#viewPeer(peer)
      if (view !== null) this.#emitHeld(view.id)
    }
  }

  /**
   * Emit the CURRENT matter.js state of one node. After an answer it is the only full account of
   * the node: the answer leaves out what matter.js already stored, also from an answer that broke
   * off before anything of it was delivered here. Two kinds of value stay out: one heard in that
   * answer or after it was asked for (a slow answer stores its older value over a push), and one
   * the node refused to give, until matter.js holds another than at the refusal.
   */
  #emitHeld(nodeId: string): void {
    const server = this.#server
    const peer = server === null ? null : this.#rawPeer(server, nodeId)
    const view = this.#viewPeer(peer)
    if (view === null) return
    const answered = this.#answered.get(nodeId)
    const origin = answered === undefined ? 'cache' : 'read'
    for (const ep of readNodeEndpoints(view.rootEndpoint)) {
      for (const attr of ep.attributes) {
        const report: MatterAttributeReport = {
          nodeId,
          endpointId: ep.number,
          clusterId: attr.clusterId,
          attributeId: attr.attributeId,
          value: toTransportSafe(attr.value),
          origin,
        }
        const key = reportKey(report)
        const last = this.#lastReports.get(key)
        const told = last !== undefined && (last.origin !== 'cache' || origin === 'cache')
        if (told && isDeepStrictEqual(last.value, report.value)) continue
        const heard = this.#heard.get(key)
        if (heard !== undefined && heard.order >= (answered ?? 0)) continue
        const refused = this.#refused.get(key)
        if (refused !== undefined && isDeepStrictEqual(refused.held, report.value)) continue
        this.#refused.delete(key)
        this.#emitIfChanged(report)
      }
    }
  }

  /** Release what is held for nodes that left the fabric. */
  #forgetNodesBut(present: ReadonlySet<string>): void {
    for (const nodeId of this.#answered.keys()) {
      if (!present.has(nodeId)) this.#answered.delete(nodeId)
    }
    for (const held of [this.#lastReports, this.#refused, this.#heard]) {
      for (const [key, path] of held) if (!present.has(path.nodeId)) held.delete(key)
    }
  }

  #emitIfChanged(report: MatterAttributeReport): void {
    if (report.value === undefined || report.value === null) return
    const key = reportKey(report)
    const prev = this.#lastReports.get(key)
    // The same value passes once more when the node confirms one that was only kept on disk.
    const confirms = prev?.origin === 'cache' && report.origin !== 'cache'
    if (prev !== undefined && !confirms && shallowEqual(prev.value, report.value)) return
    this.#lastReports.set(key, report)
    for (const handler of this.#handlers) {
      try {
        handler(report)
      } catch (err: unknown) {
        this.#logger.warn('MatterJsController: report handler threw', {
          meta: { error: errMsg(err) },
        })
      }
    }
  }
}

/** True when `value` is iterable. */
function isIterable(value: unknown): value is Iterable<unknown> {
  return isRecord(value) && typeof Reflect.get(value, Symbol.iterator) === 'function'
}

interface HeardAttribute {
  readonly nodeId: string
  readonly order: number
}

/** `held`: the value matter.js had at the refusal. Another one later came from the node. */
interface RefusedAttribute extends MatterAttributePath {
  readonly held: unknown
}

/** `node:endpoint:cluster:attribute`. */
function reportKey(path: MatterAttributePath): string {
  return `${path.nodeId}:${path.endpointId}:${path.clusterId}:${path.attributeId}`
}

/** Cheap equality for primitive attribute values (objects always re-emit). */
function shallowEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b) return false
  if (typeof a === 'object') return false
  return false
}

/** The operational node id of a peer that joined the fabric (`peerAddress.nodeId`), else null. */
function peerNodeId(peer: Record<string, unknown>): string | null {
  const addr = peer['peerAddress']
  if (isRecord(addr)) {
    const nodeId = addr['nodeId']
    if (typeof nodeId === 'number' || typeof nodeId === 'bigint') return String(nodeId)
    if (typeof nodeId === 'string' && nodeId.length > 0) return nodeId
  }
  // No `id` fallback: a client node matter.js created at discovery has an id ("peer3") but no
  // peer address, and is not a node of this fabric.
  return null
}

/** The node answered its interview: BasicInformation is readable and a device endpoint exists. */
function isInterviewed(peer: Record<string, unknown>): boolean {
  if (peerLabel(peer) === null) return false
  return readNodeEndpoints(peer).some((ep) => ep.number !== 0 && ep.deviceTypeIds.length > 0)
}

/** Liveness from the peer's `lifecycle.isOnline`. */
function peerOnline(peer: Record<string, unknown>): boolean {
  const lifecycle = peer['lifecycle']
  if (isRecord(lifecycle)) {
    const online = lifecycle['isOnline']
    if (typeof online === 'boolean') return online
  }
  return false
}

/** Best-effort human label from BasicInformation state, else null. */
function peerLabel(peer: Record<string, unknown>): string | null {
  const stateOf = peer['stateOf']
  if (typeof stateOf !== 'function') return null
  let basic: unknown
  try {
    basic = Reflect.apply(stateOf, peer, ['basicInformation'])
  } catch {
    return null
  }
  if (!isRecord(basic)) return null
  const product = basic['productName']
  const vendor = basic['vendorName']
  const node = basic['nodeLabel']
  const parts = [vendor, product, node].filter(
    (v): v is string => typeof v === 'string' && v.length > 0,
  )
  return parts.length > 0 ? parts.join(' ') : null
}
