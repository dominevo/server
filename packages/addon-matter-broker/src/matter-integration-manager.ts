import { errMsg, type IScopedLogger } from '@dominevo/types'
import {
  type CommissionResult,
  type MatterAttributeReport,
  type MatterCommandInvocation,
  type MatterController,
  type MatterControllerOptions,
  type MatterNodeSnapshot,
  type MatterAttributeWrite,
  type MatterReadRequest,
  type Unsubscribe,
  type WithdrawResult,
} from './matter-controller.js'
import { MatterJsController } from './matter-controller-impl.js'
import { matterNodes } from './matter-gateway.js'
import { mappableEndpoints } from './matter-node-reconcile.js'
import type { MatterConnection } from './config.js'
import {
  CommissionFailureCode,
  CommissionPhase,
  FABRIC_LEFT_ON_DEVICE_HINT,
  IDLE_COMMISSION_PROGRESS,
  MatterAdoptionRefusal,
  commissionFailureMessage,
  type CommissionProgress,
} from './matter-commission-progress.js'

/** Status of a single Matter fabric connection. */
export type MatterBrokerStatus = 'connected' | 'disconnected' | 'connecting' | 'error'

/** Bound on one node's withdrawal when a whole fabric is removed. */
export const LEAVE_FABRIC_TIMEOUT_MS = 15_000

/** What a re-interview found: whether the structure moved, and how many endpoints are new or changed. */
export interface ReinterviewResult {
  readonly changed: boolean
  readonly rebuiltChildren: number
}

/** Per node: did the device keep our fabric slot after the fabric tried to leave it. */
export interface NodeFabricLeave {
  readonly nodeId: string
  readonly fabricLeftOnDevice: boolean
}

function endpointKey(ep: MatterNodeSnapshot['endpoints'][number]): string {
  return `${ep.endpointId}|${[...ep.clusterIds].sort().join(',')}|${[...(ep.deviceTypeIds ?? [])].sort().join(',')}`
}

function diffStructure(
  before: MatterNodeSnapshot | null,
  after: MatterNodeSnapshot,
): ReinterviewResult {
  // No baseline (a cold gateway) means nothing to compare with: report no change, never every endpoint.
  if (before === null) return { changed: false, rebuiltChildren: 0 }
  const known = new Set(before.endpoints.map(endpointKey))
  const rebuiltChildren = after.endpoints.filter((ep) => !known.has(endpointKey(ep))).length
  const removed = before.endpoints.length - (after.endpoints.length - rebuiltChildren)
  return { changed: rebuiltChildren > 0 || removed > 0, rebuiltChildren }
}

/** Immutable snapshot returned by {@link MatterIntegrationManager.getInfo}. */
export interface MatterBrokerInfo {
  readonly id: string
  readonly name: string
  readonly kind: 'matter'
  readonly status: MatterBrokerStatus
  readonly info: Record<string, unknown>
  readonly lastCheckedAt: number | null
  readonly error: string | null
}

/** Factory seam: build a controller (tests inject a fake; default = matter.js stub). */
export type MatterControllerFactory = (options: MatterControllerOptions) => MatterController

/** Constructor options for {@link MatterIntegrationManager}. */
export interface MatterIntegrationManagerOptions {
  readonly id: string
  readonly name: string
  readonly connection: MatterConnection
  readonly dataDir: string
  readonly logger: IScopedLogger
  readonly onConnected: (brokerId: string) => void
  readonly onDisconnected: (brokerId: string) => void
  /** Fired when the commissioned-node set changes (PULL reconcile). */
  readonly onNodesChanged: (brokerId: string, nodes: readonly MatterNodeSnapshot[]) => void
  /** Fired on every attribute report so the addon can fan it to children. */
  readonly onAttributeReport: (brokerId: string, report: MatterAttributeReport) => void
  /**
   * A node finished its interview: the addon adopts it (name and entities are real by now).
   * A throw fails the commissioning and the node is taken off the fabric again.
   */
  readonly onNodeCommissioned?: (brokerId: string, node: MatterNodeSnapshot) => Promise<void>
  /** Whether a node already has its device (the boot sweep); it throws when that is unknown. */
  readonly isNodeAdopted?: (brokerId: string, nodeId: string) => Promise<boolean>
  /** Factory seam for testing. */
  readonly makeController?: MatterControllerFactory
  /** Bound on one node's withdrawal when the fabric is removed (default {@link LEAVE_FABRIC_TIMEOUT_MS}). */
  readonly leaveTimeoutMs?: number
}

/**
 * Wraps exactly one {@link MatterController} (= one fabric). Boots the controller
 * on `start()`, subscribes to attribute reports, runs a periodic PULL reconcile
 * of the node inventory, and publishes the live snapshot on the shared
 * {@link matterNodes} resolver so device classes read live state.
 *
 * Mirrors the Ecowitt / Dreame integration manager. `onShutdown` closes the
 * controller FIRST (the stream-broker discipline: a graceful respawn must not
 * leak the controller's OS sockets / subscriptions) — implemented in `stop()`.
 */
export class MatterIntegrationManager {
  readonly #id: string
  readonly #name: string
  #connection: MatterConnection
  readonly #dataDir: string
  readonly #logger: IScopedLogger
  readonly #onConnected: (brokerId: string) => void
  readonly #onDisconnected: (brokerId: string) => void
  readonly #onNodesChanged: (brokerId: string, nodes: readonly MatterNodeSnapshot[]) => void
  readonly #onAttributeReport: (brokerId: string, report: MatterAttributeReport) => void
  readonly #onNodeCommissioned: (brokerId: string, node: MatterNodeSnapshot) => Promise<void>
  readonly #isNodeAdopted: (brokerId: string, nodeId: string) => Promise<boolean>
  readonly #makeController: MatterControllerFactory
  readonly #leaveTimeoutMs: number

  #controller: MatterController | null = null
  #sweepRun: Promise<void> = Promise.resolve()
  #reportUnsub: Unsubscribe | null = null
  #eventUnsub: Unsubscribe | null = null
  #reconcileTimer: ReturnType<typeof setInterval> | null = null
  #status: MatterBrokerStatus = 'disconnected'
  #nodeCount = 0
  #lastCheckedAt: number | null = null
  #error: string | null = null
  #commission: CommissionProgress = IDLE_COMMISSION_PROGRESS
  #commissioning = false

  constructor(options: MatterIntegrationManagerOptions) {
    this.#id = options.id
    this.#name = options.name
    this.#connection = options.connection
    this.#dataDir = options.dataDir
    this.#logger = options.logger
    this.#onConnected = options.onConnected
    this.#onDisconnected = options.onDisconnected
    this.#onNodesChanged = options.onNodesChanged
    this.#onAttributeReport = options.onAttributeReport
    this.#onNodeCommissioned = options.onNodeCommissioned ?? (async () => undefined)
    this.#isNodeAdopted = options.isNodeAdopted ?? (async () => true)
    this.#leaveTimeoutMs = options.leaveTimeoutMs ?? LEAVE_FABRIC_TIMEOUT_MS
    this.#makeController =
      options.makeController ??
      ((opts) =>
        new MatterJsController(
          {
            ...opts,
            onCommissionProgress: (progress) => {
              this.#commission = progress
            },
            resolveDeviceId: (nodeId) => matterNodes.deviceIdFor(nodeId),
            // A node dropping off the mesh must reach its devices now, not at
            // the next reconcile tick: a lock that cannot be reached is
            // offline, never "still locked".
            onNodePresence: () => {
              void this.reconcile()
            },
          },
          this.#logger,
        ))
  }

  /** Latest commissioning phase for `broker.getState({ key: 'commission' })`. */
  getCommissionProgress(): CommissionProgress {
    return this.#commission
  }

  /** The connection settings the manager is currently configured with. */
  getConnection(): MatterConnection {
    return this.#connection
  }

  /** Immutable snapshot of current manager state. */
  getInfo(): MatterBrokerInfo {
    return {
      id: this.#id,
      name: this.#name,
      kind: 'matter',
      status: this.#status,
      info: { nodeCount: this.#nodeCount },
      lastCheckedAt: this.#lastCheckedAt,
      error: this.#error,
    }
  }

  /**
   * Commission a node and adopt it: the controller returns once the interview landed, the
   * reconcile publishes the real endpoints, and the addon adopts the node under its real
   * name. There is no commissioned-but-not-adopted resting state: an adoption that fails
   * takes the node off the fabric again and reports why.
   */
  async commissionNode(pairingCode: string): Promise<CommissionResult> {
    const controller = this.requireController()
    this.#commissioning = true
    try {
      let result: CommissionResult
      try {
        result = await controller.commissionNode(pairingCode)
      } catch (err: unknown) {
        this.#logger.warn('MatterIntegrationManager: commissioning failed', {
          tags: { brokerId: this.#id },
          meta: { error: errMsg(err) },
        })
        await this.reconcile()
        throw err
      }
      try {
        await this.#adoptCommissioned(result.nodeId)
        this.#commission = {
          phase: CommissionPhase.Done,
          failure: null,
          message: null,
        }
        return result
      } catch (err: unknown) {
        throw await this.#failAdoption(controller, result.nodeId, err)
      }
    } finally {
      this.#commissioning = false
    }
  }

  /** Publish the node's real endpoints and hand it to the addon, refusing an empty container. */
  async #adoptCommissioned(nodeId: string): Promise<void> {
    await this.reconcile()
    const node = matterNodes.getNode(this.#id, nodeId)
    if (node === null) throw new Error(`node ${nodeId} missing from the published inventory`)
    if (mappableEndpoints(node).length === 0) {
      throw new MatterAdoptionRefusal(
        CommissionFailureCode.UnsupportedDevice,
        `node ${nodeId} exposes no endpoint Dominevo can map to a device (a bridge or an unsupported device type)`,
      )
    }
    this.#commission = {
      phase: CommissionPhase.Adopting,
      failure: null,
      message: null,
    }
    await this.#onNodeCommissioned(this.#id, node)
  }

  /**
   * An adoption that cannot complete: take the node off the fabric with a real decommission,
   * say so when the device keeps our fabric slot, and always republish the inventory.
   */
  async #failAdoption(controller: MatterController, nodeId: string, err: unknown): Promise<Error> {
    const reason = errMsg(err)
    const code =
      err instanceof MatterAdoptionRefusal ? err.code : CommissionFailureCode.AdoptionFailed
    this.#logger.warn('MatterIntegrationManager: adoption after commissioning failed', {
      tags: { brokerId: this.#id },
      meta: { nodeId, error: reason, code },
    })
    const fabricLeftOnDevice = await this.#withdraw(controller, nodeId)
    const detail = `${code === CommissionFailureCode.AdoptionFailed ? 'adoption failed: ' : ''}${reason}`
    const message = commissionFailureMessage(
      code,
      fabricLeftOnDevice ? `${detail}. ${FABRIC_LEFT_ON_DEVICE_HINT}` : detail,
    )
    this.#commission = {
      phase: CommissionPhase.Failed,
      failure: code,
      message,
      ...(fabricLeftOnDevice ? { fabricLeftOnDevice: true } : {}),
    }
    return new Error(message, { cause: err })
  }

  /** Decommission a node; true when the device kept our fabric slot. Reconcile always runs. */
  async #withdraw(controller: MatterController, nodeId: string): Promise<boolean> {
    let fabricLeftOnDevice = false
    try {
      fabricLeftOnDevice = (await controller.withdrawNode(nodeId)).fabricLeftOnDevice
    } catch (withdrawErr: unknown) {
      fabricLeftOnDevice = true
      this.#logger.warn('MatterIntegrationManager: node could not be withdrawn from the fabric', {
        tags: { brokerId: this.#id },
        meta: { nodeId, error: errMsg(withdrawErr) },
      })
    } finally {
      await this.reconcile()
    }
    return fabricLeftOnDevice
  }

  /**
   * One sweep after the controller started: a node commissioned before automatic adoption
   * (or whose adoption was cut short) has a peer address and no device. Each such node goes
   * through the same adoption path as a fresh commissioning, and is withdrawn when that fails.
   */
  async #sweepUnadopted(controller: MatterController): Promise<void> {
    if (this.#commissioning) {
      this.#logger.info(
        'MatterIntegrationManager: unadopted-node sweep skipped, a commissioning runs',
        {
          tags: { brokerId: this.#id },
        },
      )
      return
    }
    for (const listed of matterNodes.getNodes(this.#id)) {
      const nodeId = listed.nodeId
      let adopted: boolean
      try {
        adopted = await this.#isNodeAdopted(this.#id, nodeId)
      } catch (err: unknown) {
        // Not knowing is not "unadopted": a live node must never be adopted twice or withdrawn.
        this.#logger.warn(
          'MatterIntegrationManager: sweep: cannot tell if a node is adopted, stopping',
          {
            tags: { brokerId: this.#id },
            meta: { nodeId, error: errMsg(err) },
          },
        )
        return
      }
      if (adopted) {
        this.#logger.debug('MatterIntegrationManager: sweep: node already adopted', {
          tags: { brokerId: this.#id },
          meta: { nodeId },
        })
        continue
      }
      this.#logger.info('MatterIntegrationManager: sweep: node has no device, adopting it', {
        tags: { brokerId: this.#id },
        meta: { nodeId },
      })
      if (!(await this.#interviewPresent(controller, nodeId))) continue
      try {
        await this.#adoptCommissioned(nodeId)
        this.#logger.info('MatterIntegrationManager: sweep: node adopted', {
          tags: { brokerId: this.#id },
          meta: { nodeId },
        })
      } catch (err: unknown) {
        // Only a verdict about THIS node withdraws it. Anything else (integration or adoption
        // provider not loaded yet, a registry or RPC error, a timeout) may pass: the node is
        // kept and the next sweep or controller start retries.
        const definitive =
          err instanceof MatterAdoptionRefusal &&
          err.code === CommissionFailureCode.UnsupportedDevice
        if (!definitive) {
          this.#logger.warn(
            'MatterIntegrationManager: sweep: adoption failed, node kept for a retry',
            {
              tags: { brokerId: this.#id },
              meta: { nodeId, error: errMsg(err) },
            },
          )
          continue
        }
        this.#logger.warn(
          'MatterIntegrationManager: sweep: unsupported device, withdrawing the node',
          {
            tags: { brokerId: this.#id },
            meta: { nodeId, error: errMsg(err), code: err.code },
          },
        )
        const left = await this.#withdraw(controller, nodeId)
        if (left) {
          this.#logger.warn('MatterIntegrationManager: sweep: the device keeps its fabric slot', {
            tags: { brokerId: this.#id },
            meta: { nodeId, fabricLeftOnDevice: true },
          })
        }
      }
    }
  }

  /**
   * The node's interview data is present, reading it once when it is not. A node that stays
   * silent (offline) is skipped, never withdrawn: a missing read says nothing about the device.
   */
  async #interviewPresent(controller: MatterController, nodeId: string): Promise<boolean> {
    const present = (): boolean => {
      const node = matterNodes.getNode(this.#id, nodeId)
      return node !== null && isReadable(node)
    }
    if (present()) return true
    try {
      await controller.readAttributes(nodeId, [
        { endpointId: 0, clusterId: BASIC_INFORMATION_CLUSTER },
      ])
      await this.reconcile()
    } catch (err: unknown) {
      this.#logger.warn('MatterIntegrationManager: sweep: node did not answer a read, left as is', {
        tags: { brokerId: this.#id },
        meta: { nodeId, error: errMsg(err) },
      })
      return false
    }
    if (present()) return true
    this.#logger.warn(
      'MatterIntegrationManager: sweep: node has no interview data yet, left as is',
      {
        tags: { brokerId: this.#id },
        meta: { nodeId },
      },
    )
    return false
  }

  /** Remove (decommission) a node, then reconcile. */
  async removeNode(nodeId: string): Promise<void> {
    await this.requireController().removeNode(nodeId)
    await this.reconcile()
  }

  /** Invoke an outbound cluster command on the live controller. */
  async invokeCommand(invocation: MatterCommandInvocation): Promise<unknown> {
    return this.requireController().invokeCommand(invocation)
  }

  /** Read whole clusters off a node through the live controller (a radio round trip). */
  async readAttributes(
    nodeId: string,
    requests: readonly MatterReadRequest[],
  ): Promise<readonly MatterAttributeReport[]> {
    return this.requireController().readAttributes(nodeId, requests)
  }

  /**
   * Write one attribute through the live controller, then read its cluster back: the node's
   * own answer, not the value that was sent, is what the settings form shows afterwards. A
   * failed read-back is logged and leaves the cache to the subscription.
   */
  async writeAttribute(write: MatterAttributeWrite): Promise<void> {
    const controller = this.requireController()
    await controller.writeAttribute(write)
    try {
      const reports = await controller.readAttributes(write.nodeId, [
        { endpointId: write.endpointId, clusterId: write.clusterId },
      ])
      for (const report of reports) matterNodes.recordAttribute(this.#id, report)
    } catch (err: unknown) {
      this.#logger.warn('MatterIntegrationManager: read-back after an attribute write failed', {
        tags: this.#tagsFor(write.nodeId),
        meta: { nodeId: write.nodeId, attributeName: write.attributeName, error: errMsg(err) },
      })
    }
  }

  /** Boot the controller, subscribe to reports, seed + schedule reconcile. */
  async start(): Promise<void> {
    if (this.#controller !== null) {
      this.#logger.warn('MatterIntegrationManager: start() called while running — stop first', {
        tags: { brokerId: this.#id },
      })
      return
    }
    this.#status = 'connecting'
    this.#error = null

    const controller = this.#makeController({
      dataDir: this.#dataDir,
      brokerId: this.#id,
    })
    this.#controller = controller

    this.#reportUnsub = controller.subscribe((report) => {
      matterNodes.recordAttribute(this.#id, report)
      this.#lastCheckedAt = Date.now()
      this.#onAttributeReport(this.#id, report)
    })

    this.#eventUnsub = controller.subscribeEvents((event) => {
      this.#lastCheckedAt = Date.now()
      if (!matterNodes.recordEvent(this.#id, event)) {
        this.#logger.debug('Matter event dropped: already delivered (replay after resubscribe)', {
          tags: this.#tagsFor(event.nodeId),
          meta: {
            nodeId: event.nodeId,
            clusterId: event.clusterId,
            eventId: event.eventId,
          },
        })
      }
    })

    try {
      await controller.start()
      this.#status = 'connected'
      this.#lastCheckedAt = Date.now()
      this.#onConnected(this.#id)
      await this.reconcile()
      this.#scheduleReconcile()
      this.#logger.info('MatterIntegrationManager: started', {
        tags: { brokerId: this.#id },
      })
      // Off the start path: the sweep waits for the persisted device list, which only arrives
      // after the addon's initialize returned. Awaiting it here would hold initialize back.
      this.#sweepRun = this.#sweepUnadopted(controller).catch((err: unknown) => {
        this.#logger.warn('MatterIntegrationManager: unadopted-node sweep failed', {
          tags: { brokerId: this.#id },
          meta: { error: errMsg(err) },
        })
      })
    } catch (err: unknown) {
      this.#status = 'error'
      this.#error = errMsg(err)
      this.#lastCheckedAt = Date.now()
      const port = boundPortFrom(this.#error)
      if (port !== null) {
        // One line, no stack: a second fabric of this addon cannot share the port.
        this.#logger.warn(
          `MatterIntegrationManager: fabric ${this.#id} not started: another fabric of this addon already holds port ${port}`,
          { tags: { brokerId: this.#id }, meta: { port } },
        )
        return
      }
      this.#logger.warn('MatterIntegrationManager: controller start failed', {
        tags: { brokerId: this.#id },
        meta: { error: errMsg(err) },
      })
    }
  }

  /**
   * Re-interview one node (dial, read all of it again), then republish the inventory so the
   * adopted device is refreshed from the new structure. Answers whether the structure changed.
   */
  async reinterviewNode(nodeId: string): Promise<ReinterviewResult> {
    const controller = this.#controller
    if (controller === null) throw new Error(`matter fabric ${this.#id} is not running`)
    const before = matterNodes.getNodes(this.#id).find((n) => n.nodeId === nodeId) ?? null
    const fresh = await controller.reinterviewNode(nodeId)
    if (fresh === null) throw new Error(`matter node ${nodeId} is not commissioned on ${this.#id}`)
    await this.reconcile()
    return diffStructure(before, fresh)
  }

  /**
   * Take every commissioned node off the fabric before the fabric itself goes away, and say,
   * per node, whether the device kept our fabric slot (an unreachable one does).
   */
  async leaveFabric(): Promise<readonly NodeFabricLeave[]> {
    const controller = this.#controller
    if (controller === null) {
      // A disabled fabric has no controller to reach the devices with: they keep our slot.
      this.#logger.warn(
        'MatterIntegrationManager: fabric not running, its nodes could not leave it and keep our fabric slot',
        { tags: { brokerId: this.#id } },
      )
      return []
    }
    const nodes = await controller.listNodes()
    return Promise.all(
      nodes.map(async (node): Promise<NodeFabricLeave> => {
        try {
          const result = await this.#withinLeaveTimeout(
            node.nodeId,
            controller.withdrawNode(node.nodeId),
          )
          return {
            nodeId: node.nodeId,
            fabricLeftOnDevice: result.fabricLeftOnDevice,
          }
        } catch (err: unknown) {
          this.#logger.warn('MatterIntegrationManager: node could not leave the fabric', {
            tags: this.#tagsFor(node.nodeId),
            meta: { nodeId: node.nodeId, error: errMsg(err) },
          })
          return { nodeId: node.nodeId, fabricLeftOnDevice: true }
        }
      }),
    )
  }

  /** An unreachable node must not stall the removal: past the bound it keeps our slot. */
  async #withinLeaveTimeout(
    nodeId: string,
    withdrawing: Promise<WithdrawResult>,
  ): Promise<WithdrawResult> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<WithdrawResult>((resolve) => {
      timer = setTimeout(() => {
        this.#logger.warn('MatterIntegrationManager: node did not answer the fabric removal', {
          tags: this.#tagsFor(nodeId),
          meta: { nodeId, timeoutMs: this.#leaveTimeoutMs },
        })
        resolve({ fabricLeftOnDevice: true })
      }, this.#leaveTimeoutMs)
    })
    try {
      return await Promise.race([withdrawing, timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  /** PULL the controller's commissioned-node list + publish to the resolver. */
  async reconcile(): Promise<void> {
    const controller = this.#controller
    if (controller === null) return
    try {
      const nodes = await controller.listNodes()
      await controller.syncSubscriptions()
      this.#nodeCount = nodes.length
      this.#lastCheckedAt = Date.now()
      matterNodes.setNodes(this.#id, nodes)
      this.#onNodesChanged(this.#id, nodes)
    } catch (err: unknown) {
      this.#error = errMsg(err)
      this.#logger.warn('MatterIntegrationManager: node reconcile failed', {
        tags: { brokerId: this.#id },
        meta: { error: errMsg(err) },
      })
    }
  }

  /** Resolves when the boot sweep of unadopted nodes has finished (tests, shutdown). */
  sweepSettled(): Promise<void> {
    return this.#sweepRun
  }

  /** Stop reconcile timer + subscription, close the controller (FIRST), null it. */
  async stop(): Promise<void> {
    if (this.#reconcileTimer !== null) {
      clearInterval(this.#reconcileTimer)
      this.#reconcileTimer = null
    }
    if (this.#reportUnsub !== null) {
      try {
        this.#reportUnsub()
      } catch {
        // best-effort
      }
      this.#reportUnsub = null
    }
    if (this.#eventUnsub !== null) {
      try {
        this.#eventUnsub()
      } catch {
        // best-effort
      }
      this.#eventUnsub = null
    }
    const controller = this.#controller
    this.#controller = null
    this.#status = 'disconnected'
    if (controller !== null) {
      try {
        await controller.stop()
      } catch (err: unknown) {
        this.#logger.warn('MatterIntegrationManager: controller stop failed', {
          tags: { brokerId: this.#id },
          meta: { error: errMsg(err) },
        })
      }
    }
    matterNodes.remove(this.#id)
    this.#onDisconnected(this.#id)
  }

  /** Atomically replace the connection: stop, swap config, start fresh. */
  async applyConnection(conn: MatterConnection): Promise<void> {
    await this.stop()
    this.#connection = conn
    await this.start()
  }

  #tagsFor(nodeId: string): { deviceId: number } | { brokerId: string } {
    const deviceId = matterNodes.deviceIdFor(nodeId)
    return deviceId !== null ? { deviceId } : { brokerId: this.#id }
  }

  #scheduleReconcile(): void {
    if (this.#reconcileTimer !== null) return
    this.#reconcileTimer = setInterval(() => {
      void this.reconcile()
    }, this.#connection.reconcileIntervalMs)
    // Don't keep the runner alive solely for the reconcile poll.
    if (typeof this.#reconcileTimer.unref === 'function') this.#reconcileTimer.unref()
  }

  private requireController(): MatterController {
    if (this.#controller === null) {
      throw new Error(`MatterIntegrationManager: controller unavailable (broker=${this.#id})`)
    }
    return this.#controller
  }
}

/**
 * The port of matter.js's address-in-use failure
 * (`Cannot bind {::}:<port> because port is already in use`), or null for any
 * other error — including `Cannot bind to … (code EACCES)`, which keeps its code.
 */
export function boundPortFrom(message: string): string | null {
  const match = /^Cannot bind \S+:(\d+) because port is already in use/.exec(message)
  return match?.[1] ?? null
}

/** True when two connections are the "same" (no controller rebuild needed). */
export function sameConnection(a: MatterConnection | null, b: MatterConnection | null): boolean {
  if (a === null || b === null) return false
  return (
    a.threadDataset === b.threadDataset &&
    a.wifiSsid === b.wifiSsid &&
    a.wifiPassword === b.wifiPassword &&
    a.reconcileIntervalMs === b.reconcileIntervalMs
  )
}

/** BasicInformation: the cluster whose read proves the node answered its interview. */
const BASIC_INFORMATION_CLUSTER = 0x28

/** The node snapshot carries what an adoption needs: a device endpoint with its device types. */
function isReadable(node: MatterNodeSnapshot): boolean {
  return node.endpoints.some((ep) => ep.endpointId !== 0 && (ep.deviceTypeIds ?? []).length > 0)
}
