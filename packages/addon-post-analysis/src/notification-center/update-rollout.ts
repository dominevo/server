/**
 * One message per update (planning#1580).
 *
 * ## What a rollout is
 *
 * One version reaching the nodes, together with the addon updates that land
 * while it does. A node joins it when it announces its restart, when it lands,
 * or when the cluster-update job that drives it says so. It settles when no node
 * is still updating, the job (if there is one) has ended and nothing happened
 * for {@link ROLLOUT_QUIET_MS}. Then ONE message names the nodes and the
 * version. Another version is another rollout, however close in time.
 *
 * ## What is never grouped
 *
 * A node that comes back on another version, that nothing confirms within the
 * deadline, or at which the job stopped, is announced at once and by name. A job
 * that stopped at its backup or its addons is announced as that, and charged to no
 * node.
 *
 * ## Why it does not depend on the events
 *
 * Every event here is telemetry (D8). The hub restarts in the middle, the
 * landing of a node can be lost, and a job reports nothing on the bus. So the
 * facts are read back: a node still `updating` is asked which version it RUNS,
 * and the job is read by RPC. A read that fails changes nothing (D49): it
 * neither lands a node nor fails it. Only the deadline fails it, and while the job
 * cannot be read that is the longer one a job gives a node.
 *
 * ## Why a message is a row
 *
 * What was decided to be said is stored first and dropped only when the
 * notification queue has it (`update-rollout-sender.ts`).
 *
 * ## "Update available"
 *
 * It is held for the same quiet time. What a rollout installs is not available
 * news; the rest is released.
 */
import type { ClusterUpdateJob, IScopedLogger, SystemEvent } from '@dominevo/types'
import { compareVersions, EventCategory, errMsg } from '@dominevo/types'
import { bounded } from './bounded.js'
import { DurableGate } from './durable-gate.js'
import { updatePackages, type NcIncomingEvent } from './event-intake.js'
import type { AddonUpdateComplete } from './addon-update-complete.js'
import type { NcNodeNameLookup } from './node-names.js'
import type { NcSystemEventSubject } from './rule-engine.js'
import type { NcUpdateNodes } from './state-summary/state-summary-service.js'
import type { NcStandingNodeFailure } from './state-summary/system-state-ledger.js'
import {
  failureMessageId,
  rolloutMessageIncoming,
  rolloutSettledIncoming,
  settledMessageId,
  nodeFailureOf,
} from './update-rollout-message.js'
import { NcRolloutSender, type NcRolloutDelivery } from './update-rollout-sender.js'
import type {
  NcHeldAvailableRow,
  NcRolloutFailure,
  NcRolloutNode,
  NcRolloutRow,
  NcRolloutStep,
  NcUpdateRolloutStore,
} from './update-rollout-store.js'

/** How long nothing must happen before a rollout is over. */
export const ROLLOUT_QUIET_MS = 5 * 60_000
/** A node that nothing confirms by then failed. Longer than the return deadline of an offline node. */
export const ROLLOUT_NODE_DEADLINE_MS = 12 * 60_000
/**
 * The same while the job cannot be read: it may be driving the node, and gives a
 * server 30 min (`cluster-update-seams.ts`).
 */
export const ROLLOUT_UNREAD_JOB_DEADLINE_MS = 35 * 60_000
/** What a node still gets after THIS process started: the hub's own landing takes a boot. */
export const ROLLOUT_AFTER_BOOT_MS = 3 * 60_000
/** A restart takes about this long: asking the version earlier only times out. */
const ROLLOUT_FIRST_READ_MS = 60_000
/** The running version of a node whose failure still stands is read again this often. */
export const STANDING_FAILURE_READ_MS = 10 * 60_000
/** A rollout with no activity whose job can never be read is not kept open for ever. */
const ROLLOUT_MAX_MS = 3 * 60 * 60_000
/** An old failure found at the first read is history, not news. */
const FAILED_JOB_FRESH_MS = 30 * 60_000
/** Cadence of the checks, and of the job read. */
export const ROLLOUT_TICK_MS = 30_000
/** A node that did not say which addons it has is asked again this often. */
export const ADDONS_ASK_AGAIN_MS = 5 * 60_000
/** A version read that hangs (the node is restarting) is given up. */
const VERSION_READ_BOUND_MS = 10_000

/** The package whose running version a node can be asked for. */
const SERVER_PACKAGE = '@dominevo/server'
const ADDONS_ROLLOUT_ID = 'rollout:addons'

export interface NcUpdateRolloutsDeps {
  readonly store: NcUpdateRolloutStore
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly nodeName: NcNodeNameLookup
  /** Hands a message to the rules, and says whether its notifications are stored. */
  readonly deliver: (event: NcIncomingEvent) => Promise<NcRolloutDelivery>
  /** What the scheduled state summary reports: the failures that still stand. */
  readonly standing: NcUpdateFailureLedger
  /** The intake's own wording of an `update.available`. */
  readonly availableIncoming: (event: SystemEvent) => NcIncomingEvent | null
  /** Is it night, hub time zone? */
  readonly isNight: (atMs: number) => boolean
  /** The server version a node RUNS; `null` when it does not know. Throws when it cannot be read. */
  readonly readRunningVersion?: (nodeId: string) => Promise<string | null>
  /** The addon versions a node reports. A throw or an empty map is no answer. */
  readonly readInstalledAddons?: (nodeId: string) => Promise<ReadonlyMap<string, string>>
  /** The latest cluster-update job; `null` when there never was one. Throws when unreadable. */
  readonly readUpdateJob?: () => Promise<ClusterUpdateJob | null>
}

/** The failures a scheduled summary reports for as long as they are true. */
export interface NcUpdateFailureLedger {
  failed(failure: NcRolloutFailure, toVersion: string | undefined): void
  /** The nodes whose standing failure ends if they run the version; not one a job stopped at. */
  nodes(): readonly NcStandingNodeFailure[]
  /** The node runs a version it was asked to. */
  nodeUpdated(nodeId: string): void
  /** An update went through with no step left behind. */
  stepsDone(): void
  /** The addon versions a node has: what was available and it proves installed is over. */
  addonsInstalled(nodeId: string, installed: ReadonlyMap<string, string>): void
  /** The server version a node runs: the server update it proves done is over. */
  serverRunning(nodeId: string, version: string): void
}

/** A restart announcement or a landing, as the intake froze it. */
interface NodeUpdateFact {
  readonly nodeId: string
  readonly packageName: string
  readonly fromVersion?: string
  readonly toVersion?: string
}

type AvailablePackage = ReturnType<typeof updatePackages>[number]

export class NcUpdateRollouts {
  private readonly gate: DurableGate
  private timer: ReturnType<typeof setInterval> | null = null
  private ticking = false
  private jobReadFailed = false
  private standingReadAt = 0
  /** Held lists a node has not proven yet: when to ask again. */
  private readonly heldAskAt = new Map<string, number>()
  /** Held lists already logged as waiting for an addon the node does not list. */
  private readonly unlistedSaid = new Set<string>()
  /** Nodes that do not say which addons they have, logged once until they do. */
  private readonly silentNodes = new Set<string>()
  /** Nodes whose rollout settled, still to be asked for their addons, and when. */
  private readonly addonsToCheck = new Map<string, number>()
  private readonly sender: NcRolloutSender

  constructor(private readonly deps: NcUpdateRolloutsDeps) {
    this.gate = new DurableGate({
      load: () => deps.store.load(),
      hasAnswered: () => deps.store.hasAnswered(),
      logger: deps.logger,
      now: deps.now,
      name: 'update-rollouts',
    })
    this.sender = new NcRolloutSender(deps)
  }

  /** Boot: read what the process before this one knew, then keep checking. */
  async start(): Promise<void> {
    if (this.timer === null) {
      this.timer = setInterval(() => {
        void this.tick()
      }, ROLLOUT_TICK_MS)
      this.timer.unref?.()
    }
    await this.gate.open()
  }

  dispose(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** A node announced that it restarts for an update. */
  observeUpdating(system: NcSystemEventSubject): void {
    const fact = this.factOf(system)
    if (fact === null) return
    this.gate.run(() => {
      this.setNode(fact, 'updating')
    })
  }

  /**
   * A node is back from its update. `runningVersion` is what it really runs,
   * when its boot could read it: another version than the one asked is a failure.
   */
  observeLanded(system: NcSystemEventSubject, runningVersion?: string): void {
    const fact = this.factOf(system)
    if (fact === null) return
    this.gate.run(() => {
      const wrong =
        runningVersion !== undefined &&
        fact.toVersion !== undefined &&
        runningVersion !== fact.toVersion
      const row = this.setNode(fact, wrong ? 'updating' : 'updated')
      if (wrong) this.fail(row, { reason: 'other-version', nodeId: fact.nodeId, runningVersion })
    })
  }

  /** An addon package landed: it joins the rollout under way, or opens one of its own. */
  observeAddon(update: AddonUpdateComplete): void {
    this.gate.run(() => {
      const now = this.deps.now()
      const row = this.deps.store.rollouts()[0] ?? {
        type: 'rollout' as const,
        id: ADDONS_ROLLOUT_ID,
        startedAt: now,
        lastActivityAt: now,
        nodes: [],
        addons: [],
      }
      // One event per addon of a package, and one per node: the same landing twice is one line.
      const same = (known: AddonUpdateComplete): boolean =>
        known.packageName === update.packageName && known.nodeId === update.nodeId
      const before = row.addons.find(same)
      const fromVersion = before?.fromVersion ?? update.fromVersion
      this.deps.store.put({
        ...row,
        lastActivityAt: now,
        addons: [
          ...row.addons.filter((known) => !same(known)),
          { ...update, ...(fromVersion !== undefined ? { fromVersion } : {}) },
        ],
      })
    })
  }

  /** An `update.available` of a server or an addon: kept until it is known who installs it. */
  holdAvailable(event: SystemEvent): void {
    this.gate.run(() => {
      // A list is the full one of its nodes: an older one still held is out of date.
      const nodes = new Set(updatePackages(event.data).map((pkg) => pkg.nodeId ?? 'hub'))
      for (const held of this.deps.store.held()) {
        if (held.data['target'] !== event.data['target']) continue
        this.keepPackages(
          held,
          'a newer list of the node replaced it',
          (pkg) => !nodes.has(pkg.nodeId ?? 'hub'),
        )
      }
      this.deps.store.put({
        type: 'held',
        id: `held:${event.id}`,
        heldAt: this.deps.now(),
        eventId: event.id,
        data: { ...event.data },
      })
      this.deps.logger.info('update available held: a rollout may be installing it', {
        meta: { eventId: event.id, packages: updatePackages(event.data).length },
      })
    })
  }

  /** A node was removed: it never confirms anything, so nothing is held for it. */
  forgetNode(nodeId: string): void {
    this.addonsToCheck.delete(nodeId)
    this.silentNodes.delete(nodeId)
    this.gate.run(() => {
      for (const held of this.deps.store.held()) {
        this.keepPackages(held, 'the node was removed', (pkg) => (pkg.nodeId ?? 'hub') !== nodeId)
      }
    })
  }

  /**
   * The node did not come back within its own deadline and is about to be
   * announced offline. `false` when its failure was already announced: one node
   * failing is one message.
   */
  noteUnreturned(nodeId: string): boolean {
    if (this.gate.since() === null) {
      // Not known yet: the offline is announced, and the node is marked once it is.
      this.gate.run(() => {
        this.noteUnreturned(nodeId)
      })
      return true
    }
    let announce = true
    for (const row of this.deps.store.rollouts()) {
      const node = row.nodes.find((known) => known.nodeId === nodeId)
      if (node?.status === 'failed') announce = false
      if (node?.status !== 'updating') continue
      this.deps.standing.failed({ reason: 'unconfirmed', nodeId }, row.toVersion)
      this.putNode(row, { ...node, status: 'failed', failure: { reason: 'unconfirmed' } })
    }
    return announce
  }

  /**
   * Asks each node what it has, before a summary lists what is available there (planning#1678).
   * Every read is bounded; one that fails says nothing and closes nothing (D49).
   */
  async proveStanding(nodes: NcUpdateNodes): Promise<void> {
    await Promise.all([
      ...nodes.addons.map((nodeId) => this.askAddons(nodeId)),
      ...nodes.servers.map(async (nodeId) => {
        const version = await this.runningVersionOf(nodeId)
        if (version !== null) this.deps.standing.serverRunning(nodeId, version)
      }),
    ])
  }

  /** One pass: the job, the nodes still updating, what settled, what is released. */
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      await this.gate.open()
      if (this.gate.since() === null) return
      const job = await this.readJob()
      if (job !== null && job !== undefined) this.applyJob(job)
      await Promise.all(this.deps.store.rollouts().map((row) => this.checkNodes(row, job)))
      await this.checkStandingFailures()
      for (const row of this.deps.store.rollouts()) this.settleIfOver(row, job)
      await this.sendMessages()
      await this.releaseHeld(job)
      await this.checkUpdatedNodes()
    } catch (err: unknown) {
      this.deps.logger.warn('update rollout check failed', { meta: { error: errMsg(err) } })
    } finally {
      this.ticking = false
    }
  }

  // ── the nodes ──────────────────────────────────────────────────

  /** What the event says about a node, or `null`, said: without a node it is in no rollout. */
  private factOf(system: NcSystemEventSubject): NodeUpdateFact | null {
    const fact = nodeUpdateFact(system)
    if (fact === null) {
      this.deps.logger.warn('update event ignored: it names no node or no package', {
        meta: { kind: system.kind, subject: system.subject },
      })
    }
    return fact
  }

  /** `at`: when it happened. A fact read late moves nothing that happened after it. */
  private setNode(
    fact: NodeUpdateFact,
    status: 'updating' | 'updated',
    at: number = this.deps.now(),
  ): NcRolloutRow {
    const row = this.openRollout(fact.packageName, fact.toVersion)
    const known = row.nodes.find((node) => node.nodeId === fact.nodeId)
    // An announcement heard after the landing it announces says nothing new.
    if (known !== undefined && (known.status === 'updated' || known.status === status)) return row
    this.leaveOtherRollouts(fact, at)
    const fromVersion = known?.fromVersion ?? fact.fromVersion
    const next = this.putNode(row, {
      nodeId: fact.nodeId,
      status,
      since: this.deps.now(),
      ...(fromVersion !== undefined ? { fromVersion } : {}),
    })
    this.deps.logger.info('update rollout: node joined', {
      meta: { rollout: row.id, nodeId: fact.nodeId, status, nodes: next.nodes.length },
    })
    return next
  }

  private putNode(row: NcRolloutRow, node: NcRolloutNode): NcRolloutRow {
    const next: NcRolloutRow = {
      ...row,
      lastActivityAt: this.deps.now(),
      nodes: [...row.nodes.filter((known) => known.nodeId !== node.nodeId), node],
    }
    this.deps.store.put(next)
    if (node.status === 'updated') this.deps.standing.nodeUpdated(node.nodeId)
    return next
  }

  /** A node that moves on to another version before confirming this one is not a failure of this one. */
  private leaveOtherRollouts(fact: NodeUpdateFact, at: number): void {
    const id = rolloutId(fact.packageName, fact.toVersion)
    for (const row of this.deps.store.rollouts()) {
      if (row.id === id || row.packageName !== fact.packageName) continue
      const node = row.nodes.find((known) => known.nodeId === fact.nodeId)
      if (node?.status !== 'updating' || node.since > at) continue
      this.deps.store.put({ ...row, nodes: row.nodes.filter((known) => known !== node) })
      this.deps.logger.info('update rollout: node left for another version', {
        meta: { rollout: row.id, nodeId: fact.nodeId, next: id },
      })
    }
  }

  private openRollout(packageName: string, toVersion: string | undefined): NcRolloutRow {
    const id = rolloutId(packageName, toVersion)
    const open = this.deps.store.rollout(id)
    if (open !== undefined) return open
    // Addons that landed just before belong to the same update.
    const addonsOnly = this.deps.store.rollout(ADDONS_ROLLOUT_ID)
    if (addonsOnly !== undefined) this.deps.store.forget(ADDONS_ROLLOUT_ID)
    const now = this.deps.now()
    const row: NcRolloutRow = {
      type: 'rollout',
      id,
      packageName,
      ...(toVersion !== undefined ? { toVersion } : {}),
      startedAt: now,
      lastActivityAt: now,
      nodes: [],
      addons: addonsOnly?.addons ?? [],
    }
    this.deps.store.put(row)
    return row
  }

  private fail(row: NcRolloutRow, failure: Exclude<NcRolloutFailure, { reason: 'step' }>): void {
    const { nodeId } = failure
    const node = row.nodes.find((known) => known.nodeId === nodeId)
    this.deps.standing.failed(failure, row.toVersion)
    const meta = { rollout: row.id, ...failure }
    if (node?.status === 'failed') {
      this.deps.logger.info('update failure not announced again: this node already was', { meta })
      return
    }
    this.deps.logger.warn('update rollout: node failed, announced now', { meta })
    this.say(row, failure, node?.since ?? row.startedAt)
    this.putNode(row, {
      nodeId,
      since: this.deps.now(),
      ...(node?.fromVersion !== undefined ? { fromVersion: node.fromVersion } : {}),
      status: 'failed',
      failure: nodeFailureOf(failure),
    })
  }

  // ── what is said ───────────────────────────────────────────────

  /** Keep a failure to be said, before anything marks it as said; then say it now. */
  private say(row: NcRolloutRow, failure: NcRolloutFailure, attemptAt: number): void {
    this.deps.store.put({
      type: 'message',
      id: failureMessageId(row, failure, attemptAt),
      at: this.deps.now(),
      silent: false,
      rollout: row,
      failure,
    })
    void this.sendMessages()
  }

  /** Offer what the queue has not stored yet; the sender never throws. */
  private async sendMessages(): Promise<void> {
    await Promise.all(
      this.deps.store.messages().map(async (message) => {
        const incoming = rolloutMessageIncoming(message, this.deps.nodeName)
        if (incoming === null || (await this.sender.offer(message.id, incoming, message.at))) {
          this.deps.store.forget(message.id)
        }
      }),
    )
  }

  /**
   * Ask each node still updating what it runs; past the deadline, that is its
   * answer. While a job drives the rollout the job keeps its own (longer)
   * deadlines, and its verdict is read instead; a job that cannot be read may be
   * driving it, so the node gets as long as a job would give it.
   */
  private async checkNodes(
    row: NcRolloutRow,
    job: ClusterUpdateJob | null | undefined,
  ): Promise<void> {
    const driven = row.jobId !== undefined && job !== undefined && isRunning(job, row.jobId)
    const now = this.deps.now()
    const due = row.nodes.filter(
      (node) => node.status === 'updating' && now - node.since >= ROLLOUT_FIRST_READ_MS,
    )
    await Promise.all(
      due.map(async (node) => {
        const running = await this.runningVersion(row, node.nodeId)
        // The row moved while the read was out: judge what it says NOW.
        const current = this.deps.store.rollout(row.id)
        const held = current?.nodes.find((known) => known.nodeId === node.nodeId)
        if (current === undefined || held?.status !== 'updating') return
        if (running !== null && running === row.toVersion) {
          this.putNode(current, { ...held, status: 'updated', since: this.deps.now() })
          this.deps.logger.info('update rollout: node confirmed by its running version', {
            meta: { rollout: row.id, nodeId: node.nodeId, runningVersion: running },
          })
          return
        }
        if (driven || this.deps.now() < this.deadlineOf(held, job === undefined)) return
        const { nodeId } = node
        this.fail(
          current,
          running === null
            ? { reason: 'unconfirmed', nodeId }
            : { reason: 'other-version', nodeId, runningVersion: running },
        )
      }),
    )
  }

  /**
   * A node that failed may still arrive, and its landing may be lost: read it
   * again, slowly, or its failure would stand in every summary for ever. A read
   * that fails, or another version, changes nothing. A node a job stopped at is not
   * asked: its version was not what failed.
   */
  private async checkStandingFailures(): Promise<void> {
    const read = this.deps.readRunningVersion
    const now = this.deps.now()
    if (read === undefined || now - this.standingReadAt < STANDING_FAILURE_READ_MS) return
    this.standingReadAt = now
    await Promise.all(
      this.deps.standing.nodes().map(async ({ nodeId, toVersion }) => {
        const running = await this.runningVersionOf(nodeId)
        if (running !== toVersion) return
        // Asked for another version while the read was out: that failure is not this one.
        const stands = this.deps.standing
          .nodes()
          .some((known) => known.nodeId === nodeId && known.toVersion === toVersion)
        if (!stands) return
        this.deps.logger.info('update failure over: the node runs the version it was asked for', {
          meta: { nodeId, runningVersion: running },
        })
        const row = this.deps.store.rollout(rolloutId(SERVER_PACKAGE, toVersion))
        const node = row?.nodes.find((known) => known.nodeId === nodeId)
        if (row !== undefined && node?.status === 'failed') {
          this.putNode(row, { ...node, status: 'updated', since: this.deps.now() })
        } else this.deps.standing.nodeUpdated(nodeId)
      }),
    )
  }

  private deadlineOf(node: NcRolloutNode, jobUnread: boolean): number {
    return Math.max(
      node.since + (jobUnread ? ROLLOUT_UNREAD_JOB_DEADLINE_MS : ROLLOUT_NODE_DEADLINE_MS),
      (this.gate.since() ?? 0) + ROLLOUT_AFTER_BOOT_MS,
    )
  }

  /** The version a node runs, `null` when it cannot be told (D49: that decides nothing). */
  private async runningVersion(row: NcRolloutRow, nodeId: string): Promise<string | null> {
    return row.packageName === SERVER_PACKAGE ? this.runningVersionOf(nodeId) : null
  }

  private async runningVersionOf(nodeId: string): Promise<string | null> {
    const read = this.deps.readRunningVersion
    if (read === undefined) return null
    try {
      return await bounded(read(nodeId), VERSION_READ_BOUND_MS)
    } catch (err: unknown) {
      this.deps.logger.debug('update rollout: running version not readable', {
        meta: { nodeId, error: errMsg(err) },
      })
      return null
    }
  }

  // ── the cluster-update job ─────────────────────────────────────

  /** `undefined` when it could not be read: not the same as "no job" (D49). */
  private async readJob(): Promise<ClusterUpdateJob | null | undefined> {
    if (this.deps.readUpdateJob === undefined) return null
    try {
      const job = await bounded(this.deps.readUpdateJob(), VERSION_READ_BOUND_MS)
      this.jobReadFailed = false
      return job
    } catch (err: unknown) {
      if (!this.jobReadFailed) {
        this.deps.logger.warn('cluster update job not readable: open rollouts stay open', {
          meta: { error: errMsg(err) },
        })
      }
      this.jobReadFailed = true
      return undefined
    }
  }

  private applyJob(job: ClusterUpdateJob): void {
    const open = this.deps.store.rollouts().find((row) => row.jobId === job.id)
    if (job.state === 'running' && open === undefined) {
      // A new job for the same version starts over: where the last one stopped is past.
      const { stopped: _stopped, ...row } = this.openRollout(SERVER_PACKAGE, job.targetVersion)
      this.deps.store.put({ ...row, jobId: job.id })
    }
    const mine = (): NcRolloutRow | undefined =>
      this.deps.store.rollouts().find((row) => row.jobId === job.id)
    for (const step of job.steps) {
      const row = mine()
      const nodeId = stepNode(step)
      if (row === undefined || nodeId === undefined || step.status !== 'ok') continue
      const at = step.finishedAt ?? job.finishedAt ?? this.deps.now()
      const known = row.nodes.find((node) => node.nodeId === nodeId)
      // The job is read again and again after it ended: what the node did since stands.
      if (known !== undefined && known.since > at) continue
      this.setNode(
        {
          nodeId,
          packageName: SERVER_PACKAGE,
          toVersion: job.targetVersion,
          ...(typeof step.fromVersion === 'string' ? { fromVersion: step.fromVersion } : {}),
        },
        'updated',
        at,
      )
    }
    if (job.state === 'succeeded') this.deps.standing.stepsDone()
    if (job.state === 'failed') this.applyFailedJob(job, mine())
  }

  private applyFailedJob(job: ClusterUpdateJob, open: NcRolloutRow | undefined): void {
    if (this.deps.store.failedJobId() === job.id) return
    const finishedAt = job.finishedAt ?? job.startedAt
    if (open === undefined && this.deps.now() - finishedAt > FAILED_JOB_FRESH_MS) {
      this.deps.store.noteFailedJob(job.id)
      this.deps.logger.info('cluster update failure not announced: it is old', {
        meta: { jobId: job.id, finishedAt },
      })
      return
    }
    const step = job.steps.find((known) => known.status === 'failed')
    const detail = step?.detail ?? job.reason ?? 'unknown'
    const nodeId = step === undefined ? undefined : stepNode(step)
    const row = open ?? this.openRollout(SERVER_PACKAGE, job.targetVersion)
    if (nodeId !== undefined) this.fail(row, { reason: 'stopped', nodeId, detail })
    else this.stopAtStep(row, job, jobStep(step), detail)
    // Last: a stop before this line finds the job again, and the same message.
    this.deps.store.noteFailedJob(job.id)
  }

  /** The job stopped at its backup or its addons: no node is to blame. */
  private stopAtStep(
    row: NcRolloutRow,
    job: ClusterUpdateJob,
    step: NcRolloutStep,
    detail: string,
  ): void {
    const failure = { reason: 'step' as const, step, detail }
    this.deps.logger.warn('update rollout: the job stopped at a step, announced now', {
      meta: { rollout: row.id, jobId: job.id, ...failure },
    })
    this.deps.standing.failed(failure, row.toVersion)
    this.say(row, failure, job.startedAt)
    this.deps.store.put({ ...row, stopped: { step, detail }, lastActivityAt: this.deps.now() })
  }

  // ── settling and releasing ─────────────────────────────────────

  private settleIfOver(row: NcRolloutRow, job: ClusterUpdateJob | null | undefined): void {
    const now = this.deps.now()
    // However long it takes: settled now, the rest of the job would be a second message.
    if (row.jobId !== undefined && job !== undefined && isRunning(job, row.jobId)) return
    // Counted from the last activity: one failed read late in a long job ends nothing.
    if (now - row.lastActivityAt < ROLLOUT_MAX_MS) {
      if (row.nodes.some((node) => node.status === 'updating')) return
      if (row.jobId !== undefined && job === undefined) return
      if (now - row.lastActivityAt < ROLLOUT_QUIET_MS) return
    }
    this.dropTakenAvailability(row)
    const silent = this.deps.isNight(now)
    const message = rolloutSettledIncoming(row, { now, nodeName: this.deps.nodeName, silent })
    if (message !== null) {
      // The message first: the rollout is forgotten only once what it says is kept.
      this.deps.store.put({
        type: 'message',
        id: settledMessageId(row),
        at: now,
        silent,
        rollout: row,
      })
      if (row.stopped === undefined) this.deps.standing.stepsDone()
    }
    this.deps.store.forget(row.id)
    if (row.packageName === SERVER_PACKAGE && this.deps.readInstalledAddons !== undefined) {
      for (const node of row.nodes) this.addonsToCheck.set(node.nodeId, now)
    }
    this.deps.logger.info('update rollout settled', {
      meta: {
        rollout: row.id,
        nodes: row.nodes.map((node) => `${node.nodeId}:${node.status}`),
        addons: row.addons.length,
        announced: message !== null,
        silent,
      },
    })
  }

  /** What this rollout brought to a node is not available news, whatever became of that node. */
  private dropTakenAvailability(row: NcRolloutRow): void {
    for (const held of this.deps.store.held()) {
      this.keepPackages(held, 'installed by the rollout', (pkg) =>
        pkg.packageName === row.packageName
          ? pkg.latestVersion !== row.toVersion ||
            !row.nodes.some((node) => node.nodeId === (pkg.nodeId ?? 'hub'))
          : !row.addons.some(
              (addon) =>
                addon.packageName === pkg.packageName && addon.toVersion === pkg.latestVersion,
            ),
      )
    }
  }

  private async releaseHeld(job: ClusterUpdateJob | null | undefined): Promise<void> {
    const now = this.deps.now()
    // Unread is not over: the rollout it drives is still open, and has its own bound.
    const jobMayRun =
      job === undefined
        ? this.deps.store.rollouts().some((row) => row.jobId !== undefined)
        : job?.state === 'running'
    const heldIds = new Set(this.deps.store.held().map((row) => row.id))
    for (const id of this.heldAskAt.keys()) if (!heldIds.has(id)) this.heldAskAt.delete(id)
    for (const id of this.unlistedSaid) if (!heldIds.has(id)) this.unlistedSaid.delete(id)
    for (const held of this.deps.store.held()) {
      if (now - held.heldAt < ROLLOUT_QUIET_MS) continue
      const tooLong = !jobMayRun && now - held.heldAt >= ROLLOUT_MAX_MS
      if (!tooLong && this.rolloutMayTake(held, job)) continue
      await this.dropAlreadyRunning(held)
      const current = await this.provenList(held.id)
      if (current === null) continue
      const incoming = this.deps.availableIncoming({
        id: current.eventId,
        timestamp: new Date(current.heldAt),
        source: { type: 'core', id: 'update-availability' },
        category: EventCategory.UpdateAvailable,
        data: current.data,
      })
      // However long it was held, the queue gets its full time to store it.
      const offeredAt = current.offeredAt ?? this.deps.now()
      if (current.offeredAt === undefined) this.deps.store.put({ ...current, offeredAt })
      if (incoming === null || (await this.sender.offer(held.id, incoming, offeredAt))) {
        this.deps.store.forget(held.id)
      }
    }
  }

  /** Is an open rollout installing any of these? Addons follow the servers, so any rollout may. */
  private rolloutMayTake(
    held: NcHeldAvailableRow,
    job: ClusterUpdateJob | null | undefined,
  ): boolean {
    const packages = updatePackages(held.data)
    if (job?.state === 'running') return true
    return this.deps.store
      .rollouts()
      .some((row) =>
        packages.some((pkg) =>
          pkg.packageName === SERVER_PACKAGE ? pkg.latestVersion === row.toVersion : true,
        ),
      )
  }

  /** A server that already runs the version (its rollout was never heard of) is not behind. */
  private async dropAlreadyRunning(held: NcHeldAvailableRow): Promise<void> {
    const read = this.deps.readRunningVersion
    if (read === undefined) return
    const current = new Set<string>()
    for (const pkg of updatePackages(held.data)) {
      if (pkg.packageName !== SERVER_PACKAGE) continue
      const nodeId = pkg.nodeId ?? 'hub'
      try {
        const running = await bounded(read(nodeId), VERSION_READ_BOUND_MS)
        if (running === pkg.latestVersion) current.add(nodeId)
      } catch (err: unknown) {
        // A failed read changes nothing: the update stays announced.
        this.deps.logger.debug('update available: running version not readable', {
          meta: { nodeId, error: errMsg(err) },
        })
      }
    }
    if (current.size === 0) return
    this.keepPackages(
      held,
      'the node already runs it',
      (pkg) => pkg.packageName !== SERVER_PACKAGE || !current.has(pkg.nodeId ?? 'hub'),
    )
  }

  /**
   * An addon that came with a node's server update is announced by nobody, so ask the
   * node what it has. Answers the list that can be said, or `null`: what the node has is
   * dropped, and what it does not prove either way stays held, on its own row when the
   * rest can go. A package it does not list may still be loading; past
   * {@link ROLLOUT_MAX_MS} it is an addon that is not loaded there, and it is said.
   */
  private async provenList(heldId: string): Promise<NcHeldAvailableRow | null> {
    const find = (): NcHeldAvailableRow | null =>
      this.deps.store.held().find((row) => row.id === heldId) ?? null
    const asked = find()
    if (this.deps.readInstalledAddons === undefined || asked?.data['target'] !== 'addon') {
      return asked
    }
    if (this.deps.now() < (this.heldAskAt.get(heldId) ?? 0)) return null
    const installed = new Map<string, ReadonlyMap<string, string> | null>()
    for (const pkg of updatePackages(asked.data)) {
      const nodeId = pkg.nodeId ?? 'hub'
      if (!installed.has(nodeId)) installed.set(nodeId, await this.askAddons(nodeId))
    }
    const versionOf = (pkg: AvailablePackage): string | undefined =>
      installed.get(pkg.nodeId ?? 'hub')?.get(pkg.packageName)
    // Read again: a newer list, or the removal of the node, may have come meanwhile.
    const latest = find()
    if (latest === null) return null
    this.keepPackages(latest, 'the node already has it', (pkg) => {
      const version = versionOf(pkg)
      return version === undefined || compareVersions(version, pkg.latestVersion) < 0
    })
    const held = find()
    if (held === null) return null
    const waited = this.deps.now() - held.heldAt >= ROLLOUT_MAX_MS
    const isProven = (pkg: AvailablePackage): boolean =>
      versionOf(pkg) !== undefined ||
      (waited && (installed.get(pkg.nodeId ?? 'hub') ?? null) !== null)
    const packages = updatePackages(held.data)
    const waiting = packages.filter((pkg) => !isProven(pkg))
    if (waiting.length === 0) return held
    return this.keepWaiting(held, packages.filter(isProven), waiting, installed)
  }

  /** Hold what is not proven, and answer the row of what is, or `null` when nothing is. */
  private keepWaiting(
    held: NcHeldAvailableRow,
    proven: readonly AvailablePackage[],
    waiting: readonly AvailablePackage[],
    installed: ReadonlyMap<string, ReadonlyMap<string, string> | null>,
  ): NcHeldAvailableRow | null {
    const target = held.data['target']
    // Its own id: the queue knows the list that goes now by the first one.
    const rest: NcHeldAvailableRow =
      proven.length === 0
        ? held
        : {
            type: 'held',
            id: `${held.id}:rest`,
            heldAt: held.heldAt,
            eventId: `${held.eventId}:rest`,
            data: { target, packages: waiting },
          }
    this.heldAskAt.set(rest.id, this.deps.now() + ADDONS_ASK_AGAIN_MS)
    const unlisted = waiting.filter((pkg) => (installed.get(pkg.nodeId ?? 'hub') ?? null) !== null)
    if (unlisted.length > 0 && !this.unlistedSaid.has(rest.id)) {
      this.unlistedSaid.add(rest.id)
      this.deps.logger.info('update available kept: the node does not list the addon', {
        meta: {
          eventId: rest.eventId,
          packages: unlisted.map((pkg) => `${pkg.nodeId ?? 'hub'}:${pkg.packageName}`),
        },
      })
    }
    if (proven.length === 0) return null
    // The rest first: a stop between the two splits the same list again.
    this.deps.store.put(rest)
    const ready: NcHeldAvailableRow = { ...held, data: { target, packages: proven } }
    this.deps.store.put(ready)
    return ready
  }

  /**
   * The addons a node has, `null` when it did not say. An answer also closes what the
   * scheduled summary lists for the node and it proves done.
   */
  private async askAddons(nodeId: string): Promise<ReadonlyMap<string, string> | null> {
    const read = this.deps.readInstalledAddons
    if (read === undefined) return null
    let reason = 'it reported no addon'
    try {
      const addons = await bounded(read(nodeId), VERSION_READ_BOUND_MS)
      if (addons.size > 0) {
        this.silentNodes.delete(nodeId)
        this.addonsToCheck.delete(nodeId)
        this.deps.standing.addonsInstalled(nodeId, addons)
        return addons
      }
    } catch (err: unknown) {
      reason = errMsg(err)
    }
    if (this.addonsToCheck.has(nodeId)) {
      this.addonsToCheck.set(nodeId, this.deps.now() + ADDONS_ASK_AGAIN_MS)
    }
    if (!this.silentNodes.has(nodeId)) {
      this.silentNodes.add(nodeId)
      this.deps.logger.info('the node did not say which addons it has: asked again until it does', {
        meta: { nodeId, reason },
      })
    }
    return null
  }

  /**
   * An update said to be available hours ago is still listed by the scheduled summary, and
   * the server update that brought the addon says nothing about it: ask the nodes of a
   * settled rollout once. One that does not answer closes nothing and is asked again.
   */
  private async checkUpdatedNodes(): Promise<void> {
    const now = this.deps.now()
    const due = [...this.addonsToCheck].filter(([, at]) => now >= at)
    await Promise.all(due.map(([nodeId]) => this.askAddons(nodeId)))
  }

  private keepPackages(
    held: NcHeldAvailableRow,
    reason: string,
    keep: (pkg: AvailablePackage) => boolean,
  ): void {
    const all = updatePackages(held.data)
    const kept = all.filter(keep)
    if (kept.length === all.length) return
    this.deps.logger.info('update available not announced', {
      meta: {
        eventId: held.eventId,
        reason,
        dropped: all
          .filter((pkg) => !kept.includes(pkg))
          .map((pkg) => `${pkg.nodeId ?? 'hub'}:${pkg.packageName}@${pkg.latestVersion}`),
        kept: kept.length,
      },
    })
    if (kept.length === 0) this.deps.store.forget(held.id)
    else this.deps.store.put({ ...held, data: { target: held.data['target'], packages: kept } })
  }
}

function rolloutId(packageName: string, toVersion: string | undefined): string {
  return `rollout:${packageName}@${toVersion ?? 'unknown'}`
}

function isRunning(job: ClusterUpdateJob | null, jobId: string): boolean {
  return job !== null && job.id === jobId && job.state === 'running'
}

function stepNode(step: ClusterUpdateJob['steps'][number]): string | undefined {
  if (step.kind === 'hub-server') return step.nodeId ?? 'hub'
  return step.kind === 'agent-server' ? step.nodeId : undefined
}

/** What a step that is no node's server is; a server step without its node counts as the job. */
function jobStep(step: ClusterUpdateJob['steps'][number] | undefined): NcRolloutStep {
  return step?.kind === 'backup' || step?.kind === 'addons' ? step.kind : 'job'
}

function nodeUpdateFact(system: NcSystemEventSubject): NodeUpdateFact | null {
  const { nodeId, packageName, textParams } = system
  if (nodeId === undefined || packageName === undefined) return null
  const fromVersion = textParams?.['fromVersion']
  const toVersion = textParams?.['toVersion']
  return {
    nodeId,
    packageName,
    ...(fromVersion !== undefined ? { fromVersion } : {}),
    ...(toVersion !== undefined ? { toVersion } : {}),
  }
}
