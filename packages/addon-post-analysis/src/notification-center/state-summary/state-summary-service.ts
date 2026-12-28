/**
 * The STATE SUMMARY, assembled (D647): the system-state ledger, the send
 * stamps, the scheduler and the preview — behind a few narrow ports, so the
 * notification centre only wires closures and the whole feature is testable
 * without it.
 */
import type {
  IScopedLogger,
  NcRule,
  NcRuleInput,
  NcServiceGateReading,
  NcStandingState,
  NcStateSummaryPreview,
  TimeSite,
} from '@dominevo/types'
import type { DurableKindDeps } from '../../durable/durable-wiring.js'
import {
  serviceGateOf,
  systemEventDeliveryModesOf,
  systemEventSummarySplitOf,
} from '@dominevo/types'
import type { NcOpenAlert } from '../alerts/open-alert.js'
import type { NcDeviceIdentity, NcDeviceNameResolver } from '../device-directory.js'
import { drawnContent } from '../drawn-content.js'
import { EnqueueRetry, enqueueRetryKey } from '../enqueue-retry.js'
import type { NcEnqueueRowResult } from '../enqueue-result.js'
import { namesReleasedImage, updatePackages } from '../event-intake.js'
import type { NcLivenessRow } from '../liveness-ledger.js'
import type { NcRuleSubject, NcServiceGateLookup, NcSystemEventSubject } from '../rule-engine.js'
import type { NcServiceValueCache } from '../service-value-cache.js'
import type { NcTextCatalog } from '../text-catalog.js'
import type { ClosedWindow } from '../timelapse/window-bounds.js'
import type { NcUpdateTitle } from '../update-title.js'
import type { NcRolloutFailure } from '../update-rollout-store.js'
import type { AddonUpdateComplete } from '../addon-update-complete.js'
import { type NcRunnerStateReads, readRunningRunners } from './runner-recovery.js'
import {
  type NcConsumableHistoryFacts,
  consumableHistoryFacts,
  type NcLevelSeries,
} from './consumable-history.js'
import { type NcStateItem, type NcStateSources, pinnedToOneConsumable } from './state-model.js'
import type { NcStoppedDevicesOf } from '../my-device-stop-verdict.js'
import { standingStateOf } from './standing-state.js'
import { type NcNodeView, stateSources } from './state-sources.js'
import {
  collectStateSummary,
  devicesOfSummary,
  singleConsumableOf,
  isEmptyStateSummary,
  isHeldByServiceValue,
  type NcStateSummary,
  type NcStateSummaryText,
  releasedImagesOf,
  stateSummaryText,
  withoutDevices,
  withoutImages,
} from './state-summary.js'
import { type NcReadOutboxRow, saidVerdict } from './said-images.js'
import { stateSummaryBlocks } from './state-summary-blocks.js'
import {
  stateSummarySectionOf,
  stateSummarySubjects,
  stateSummaryTestRecordId,
} from './state-summary-delivery.js'
import {
  NcStateSummaryScheduler,
  type NcStateSummaryTickReport,
} from './state-summary-scheduler.js'
import { type NcReleasedImage, NcStateSummaryStampStore } from './state-summary-stamps.js'
import type { NcStateSummaryTest } from './state-summary-test.js'
import {
  HUB_NODE,
  isUpdateTarget,
  NcSystemStateLedger,
  NcSystemStateStore,
  type NcStandingNodeFailure,
  type NcUpdateList,
  type NcStandingUpdate,
} from './system-state-ledger.js'

export interface NcStateSummaryServiceDeps extends DurableKindDeps {
  readonly logger: IScopedLogger
  readonly now: () => number
  /** The site whose season / holiday a schedule's `modes` clause reads (planning#1137). */
  readonly scheduleSite?: () => TimeSite | undefined
  /** Every ENABLED `system-event` rule. */
  readonly rules: () => readonly NcRule[]
  readonly alerts: () => readonly NcOpenAlert[] | null
  readonly liveness: () => readonly NcLivenessRow[] | null
  readonly lookup: (deviceId: number) => NcDeviceIdentity | undefined
  /** Has the device directory answered once (`NcDeviceDirectory.isWarm`)? */
  readonly devicesAnswered: () => boolean
  /**
   * The node directory (`nodes.directory`, the cheap registry-plus-history
   * list — never `nodes.topology`, D315). Read once per summary: the D8
   * reconcile. Absent = never answered, and the node sections say so.
   */
  readonly readNodes?: () => Promise<NcNodeDirectoryAnswer>
  /** The readable name a package declares, mirrored in memory. */
  readonly packageName?: (packageName: string) => string | undefined
  /**
   * The runner state (D708): is a crash-looped runner running again? Read once
   * per summary; only a positive answer closes a crash-loop row. Absent = the
   * rows close only on their events, as before.
   */
  readonly readRunners?: NcRunnerStateReads
  /**
   * Asks these nodes what they really have (planning#1678). An answer closes the updates it proves
   * done, in the ledger; no answer closes nothing. Bounded, never throws. Absent = nobody to ask.
   */
  readonly proveUpdates?: (nodes: NcUpdateNodes) => Promise<void>
  readonly livenessHoldoffMs: number
  readonly isMuted: (deviceId: number) => boolean
  readonly texts: () => NcTextCatalog
  /** The directory's current device name, read when the summary is worded. */
  readonly resolveName?: NcDeviceNameResolver
  /** Warm the directory (bounded) before a summary is worded; never throws. */
  readonly ensureNames?: () => Promise<void>
  /**
   * One consumable's level history, read for the summary of a single item
   * (planning#1498). `null` = the device has no such series. A throw is an
   * unanswered read; either way the sentence falls back to the episode's own
   * facts.
   */
  readonly readConsumableLevels?: (query: NcConsumableLevelQuery) => Promise<NcLevelSeries | null>
  /** How long the history may take before the summary is worded without it. */
  readonly historyTimeoutMs?: number
  /** Build the rule's outbox rows for this subject (`only` these recipients) and enqueue them. */
  readonly enqueue: (
    rule: NcRule,
    subject: NcRuleSubject,
    origin: NcStateSummaryOrigin,
    only?: ReadonlySet<string>,
  ) => Promise<NcStateSummaryEnqueued>
  /** The `serviceValue` gates of the rules: held for a window, one fresh read for a preview. Absent = not known. */
  readonly serviceValues?: Pick<NcServiceValueCache, 'gateOf' | 'readFresh'>
  /** Who a rule speaks to, and what became of a message (planning#1678). Absent = no image was said. */
  readonly saidImages?: NcSaidImagesReads
  /** Who stopped which camera for themselves (planning#1504). Absent = nobody. */
  readonly deviceStops?: NcSummaryDeviceStops
}

export interface NcSummaryDeviceStops {
  readonly isStoppedByAnyone: (deviceId: number) => boolean
  readonly stoppedDevicesOf: NcStoppedDevicesOf
  /** The target ids a summary of the rule addresses. */
  readonly recipients: (rule: NcRule) => Promise<readonly string[]>
}

export interface NcSaidImagesReads {
  readonly readRow: NcReadOutboxRow
  /** The target ids a summary of the rule addresses. */
  readonly recipients: (rule: NcRule) => Promise<readonly string[]>
}

/** Who has had which released image, among the recipients of one rule. */
interface NcImagesHad {
  readonly recipients: readonly string[]
  readonly had: (targetId: string, image: NcReleasedImage) => boolean
}

/** One wording of a summary, and who gets it (absent = everybody). */
interface NcWordedFor {
  readonly summary: NcStateSummary
  readonly only?: ReadonlySet<string>
}

/** The nodes a standing update names, by what has to be asked. */
export interface NcUpdateNodes {
  readonly addons: readonly string[]
  readonly servers: readonly string[]
}

/** One read of an item's level history: a recent raw window and an older hourly one. */
export interface NcConsumableLevelQuery {
  readonly deviceId: number
  readonly itemKey: string
  readonly fromMs: number
  readonly toMs: number
  readonly resolution: 'raw' | '1h'
}

/** Raw points are kept a few days; older ones are hourly rollups (device-history). */
const HISTORY_RAW_WINDOW_MS = 7 * 86_400_000
const HISTORY_ROLLUP_WINDOW_MS = 90 * 86_400_000
/** The summary is never held back longer than this by a history read. */
const DEFAULT_HISTORY_TIMEOUT_MS = 2_000

/**
 * Whose row it is: a scheduled window (`system`), or a TEST an operator
 * pressed (`synthetic` — the outbox and the notification mark it as a test,
 * exactly like every other rule test, review M5).
 */
export type NcStateSummaryOrigin = 'system' | 'synthetic'

/** What one enqueue did: the rows inserted and the targets they address. */
export interface NcStateSummaryEnqueued {
  readonly inserted: number
  /** One entry per row the outbox was asked for: a `failed` one was NOT stored (planning#1505). */
  readonly rows: readonly NcEnqueueRowResult[]
  readonly targetIds: readonly string[]
}

/** What `nodes.directory` answers, as far as the summary reads it. */
export interface NcNodeDirectoryAnswer {
  readonly nodes: readonly {
    readonly id: string
    readonly isOnline: boolean
    /** The heading of a per-node section (D708); the id when absent. */
    readonly name?: string
    readonly isHub?: boolean
  }[]
  readonly complete: boolean
}

function stringOf(data: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = data[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * The full list a check of a node carries (`update.available`, or
 * `update.snapshot` when it has no news), and the nodes it speaks for: every
 * node a row names, plus the event's own `nodeId`. An empty list says that node
 * is current.
 */
export function updateListOf(data: Readonly<Record<string, unknown>>): NcUpdateList | null {
  const target = data['target']
  if (!isUpdateTarget(target)) return null
  const rows = updatePackages(data)
  const released = namesReleasedImage(data)
  // An older server names the baked server and npm's: no image has either version.
  if (target === 'wrapper' && rows.length > 0 && !released) return null
  const eventNode = stringOf(data, 'nodeId')
  const nodes = new Set(rows.map((row) => row.nodeId ?? eventNode ?? HUB_NODE))
  if (eventNode !== undefined) nodes.add(eventNode)
  const withNode = rows.map((row) =>
    row.nodeId === undefined && eventNode !== undefined ? { ...row, nodeId: eventNode } : row,
  )
  return {
    target,
    nodeIds: [...nodes],
    rows: withNode,
    ...(released ? { releasedImage: true as const } : {}),
  }
}

interface NcCollectOptions {
  /** Absent = the operator's mutes. */
  readonly isMuted?: (deviceId: number) => boolean
  readonly services: NcServiceGateLookup
}

/** A reading made before the summary is collected; none = the value is not known. */
function servicesReading(reading: NcServiceGateReading | undefined): NcServiceGateLookup {
  return (gate) => reading ?? serviceGateOf(gate, undefined)
}

function withoutServiceValue({ conditions, ...rule }: NcRule): NcRule {
  const { serviceValue: _left, ...kept } = conditions
  return { ...rule, conditions: kept }
}

export class NcStateSummaryService {
  private readonly stateStore: NcSystemStateStore
  private readonly stampStore: NcStateSummaryStampStore
  readonly ledger: NcSystemStateLedger
  private readonly scheduler: NcStateSummaryScheduler
  private readonly retry = new EnqueueRetry(() => this.deps.now())

  /** Close every open system state of a forgotten node (#265). */
  closeNodeState(nodeId: string): number {
    return this.ledger.closeNodeRows(nodeId)
  }

  /** Drop a deleted device's mirrored state rows (D871). */
  evictDevice(deviceId: number): number {
    return this.stateStore.evictDevice(deviceId)
  }

  constructor(private readonly deps: NcStateSummaryServiceDeps) {
    this.stateStore = new NcSystemStateStore({ records: deps.records, logger: deps.logger })
    this.stampStore = new NcStateSummaryStampStore({ records: deps.records, logger: deps.logger })
    this.ledger = new NcSystemStateLedger({ rows: this.stateStore.port(), logger: deps.logger })
    this.scheduler = new NcStateSummaryScheduler({
      rules: deps.rules,
      stamps: this.stampStore.port(),
      collect: (rule, nowMs) =>
        this.collect(rule, nowMs, {
          services: (gate, owner) =>
            deps.serviceValues?.gateOf(gate, owner) ?? serviceGateOf(gate, undefined),
        }),
      deliver: (rule, summary, window) => this.deliver(rule, summary, window),
      now: deps.now,
      logger: deps.logger,
      retainRetries: (ruleIds) => this.retry.retain(ruleIds, this.deps.logger),
      forgetRetries: (ruleId) => this.retry.forget(ruleId),
      ...(deps.scheduleSite !== undefined ? { scheduleSite: deps.scheduleSite } : {}),
    })
  }

  /** Boot back-fill. Each load that fails leaves its mirror unanswered — the summary then says so. */
  async load(): Promise<{ readonly states: number; readonly stamps: number }> {
    const states = await this.stateStore.load()
    const stamps = await this.stampStore.load()
    return { states, stamps }
  }

  /** One system subject the intake accepted. */
  observeSystem(system: NcSystemEventSubject, atMs: number): void {
    this.ledger.observe(system, atMs)
  }

  /**
   * The RAW bus event, before the intake's gates (D647 review I1/I3/I5): the
   * facts that close or replace a state even when no notification is owed —
   * any `stream.online`, the full list of what is behind on a node, an addon
   * that started, a camera the balancer placed.
   */
  observeRawEvent(
    category: string,
    data: Readonly<Record<string, unknown>>,
    atMs: number,
    sourceNodeId?: string,
  ): void {
    switch (category) {
      case 'stream.online': {
        const deviceId = data['deviceId']
        if (typeof deviceId === 'number') this.ledger.observeStreamOnline(deviceId)
        return
      }
      case 'update.available':
      case 'update.snapshot': {
        const list = updateListOf(data)
        if (list !== null) this.ledger.observeUpdateList(list, atMs)
        else if (data['target'] === 'wrapper') {
          this.deps.logger.info('an image compared with npm is not news — the server is older', {
            meta: { nodeId: data['nodeId'], latestVersion: data['latestVersion'] },
          })
        }
        return
      }
      case 'addon.started':
      case 'addon.restarted': {
        const addonId = stringOf(data, 'addonId')
        // The NODE is the event's `source.nodeId` — the broker node id a
        // crash-loop row carries. `data.agent` is the agent's display NAME
        // (`DOMINEVO_AGENT_NAME ?? 'hub'`) and never matched on an agent. An
        // in-process `addon.started` names no node: it is THIS process's
        // node, the hub (the centre evaluates only there), and only the hub's
        // rows are closed by it.
        if (addonId !== undefined) {
          this.ledger.observeAddonStarted(addonId, sourceNodeId ?? HUB_NODE)
        }
        return
      }
      case 'pipeline.camera-assigned': {
        const nodeId = stringOf(data, 'agentNodeId')
        const placed = data['pinned'] === false && data['reason'] !== 'unassigned'
        if (nodeId !== undefined && placed) this.ledger.observeCameraPlaced(nodeId)
        return
      }
      default:
        return
    }
  }

  observeDetection(deviceId: number): void {
    this.ledger.observeDetection(deviceId)
  }

  observeAddonUpdated(update: AddonUpdateComplete): void {
    this.ledger.observeAddonUpdated(update)
  }

  observeServerRunning(nodeId: string, version: string): void {
    this.ledger.observeServerRunning(nodeId, version)
  }

  observeAddonsInstalled(nodeId: string, installed: ReadonlyMap<string, string>): void {
    this.ledger.observeAddonsInstalled(nodeId, installed)
  }

  /** An update failure that stands until {@link observeNodeUpdated} / {@link observeUpdateStepsDone}. */
  observeUpdateFailed(
    failure: NcRolloutFailure,
    toVersion: string | undefined,
    atMs: number,
  ): void {
    this.ledger.observeUpdateFailed(failure, toVersion, atMs)
  }

  failedUpdateNodes(): readonly NcStandingNodeFailure[] {
    return this.ledger.failedUpdateNodes()
  }

  observeNodeUpdated(nodeId: string): void {
    this.ledger.observeNodeUpdated(nodeId)
  }

  observeUpdateStepsDone(): void {
    this.ledger.observeUpdateStepsDone()
  }

  tick(): Promise<NcStateSummaryTickReport> {
    return this.scheduler.tick()
  }

  /**
   * The summary this rule would send NOW (`previewStateSummary`) — sends nothing, stamps nothing.
   * Its service value is read for the house, as the dry run reads it: a draft proves no owner.
   */
  async preview(rule: NcRule | NcRuleInput): Promise<NcStateSummaryPreview> {
    const nowMs = this.deps.now()
    const gate = rule.conditions.serviceValue
    const reading =
      gate === undefined ? undefined : await this.deps.serviceValues?.readFresh(gate, undefined)
    const summary = await this.collect(rule, nowMs, { services: servicesReading(reading) })
    await this.deps.ensureNames?.()
    const text = await this.word(rule, summary, nowMs)
    const split = systemEventSummarySplitOf(rule)
    const empty = isEmptyStateSummary(summary)
    // What would be SENT (D698): one row, or one per section with something to
    // say — nothing at all when there is nothing to report.
    const rows = empty
      ? []
      : split === 'section'
        ? text.sections.map((section) => ({
            section: section.id,
            title: this.previewTitle(section.updateTitle) ?? section.title,
            text: section.body,
            count: section.count,
          }))
        : [
            {
              title:
                this.previewTitle(text.updateTitle) ??
                text.sections.map((section) => section.title).join(', '),
              text: text.text,
              count: text.count,
            },
          ]
    return {
      empty,
      split,
      rows,
      count: text.count,
      text: text.text,
      sections: summary.sections.map((section) => ({
        id: section.id,
        status: section.status,
        items: section.items.length,
        ...(section.reason !== undefined ? { reason: section.reason } : {}),
      })),
      dropped: { ...summary.dropped },
      excludedGroups: [...summary.excludedGroups],
      ...(summary.serviceValue === undefined ? {} : { serviceValue: summary.serviceValue }),
    }
  }

  /** The title a row about updates is sent with. */
  private previewTitle(title: NcUpdateTitle | undefined): string | undefined {
    if (title === undefined) return undefined
    return this.deps.texts().text({
      key: title.titleKey,
      count: title.count,
      vars: { summaryCount: String(title.count), ...title.params },
    })
  }

  /**
   * TEST the rule (D698, `nc.testRule`): the summary it would send NOW,
   * ENQUEUED through the ordinary outbox under a test record id — split as the
   * rule is. The per-camera mute is bypassed, as every rule test bypasses it,
   * and a summary has no cooldown to bypass. Nothing to report sends nothing
   * and SAYS so, per section.
   *
   * `serviceReading` is what its `serviceValue` gate reads for the tester; `null` leaves the gate
   * out, as in {@link planRuleTest}.
   */
  async test(
    rule: NcRule,
    serviceReading?: NcServiceGateReading | null,
  ): Promise<NcStateSummaryTest> {
    const nowMs = this.deps.now()
    const summary = await this.collect(
      serviceReading === null ? withoutServiceValue(rule) : rule,
      nowMs,
      { isMuted: () => false, services: servicesReading(serviceReading ?? undefined) },
    )
    const split = systemEventSummarySplitOf(rule)
    const recordId = stateSummaryTestRecordId(rule.id, nowMs)
    const sections = summary.sections.map((section) => ({
      id: section.id,
      status: section.status,
      items: section.items.length,
      ...(section.reason !== undefined ? { reason: section.reason } : {}),
    }))
    const meta = { ruleId: rule.id, rule: rule.name, split, bypassMute: true }
    if (isHeldByServiceValue(summary)) {
      this.deps.logger.info('state summary TEST not sent — its service value does not let it', {
        meta: { ...meta, ...summary.serviceValue },
      })
      return {
        recordId,
        split,
        nothingToReport: false,
        heldByServiceValue: true,
        sections,
        rows: [],
      }
    }
    if (isEmptyStateSummary(summary)) {
      this.deps.logger.info('state summary TEST has nothing to report — not sent', {
        meta: { ...meta, dropped: summary.dropped },
      })
      return { recordId, split, nothingToReport: true, sections, rows: [] }
    }
    await this.deps.ensureNames?.()
    const text = await this.word(rule, summary, nowMs)
    const subjects = stateSummarySubjects({
      rule,
      summary,
      text,
      window: { startMs: nowMs, endMs: nowMs },
      split,
      recordBase: recordId,
    })
    const rows: NcStateSummaryTest['rows'][number][] = []
    for (const subject of subjects) {
      const enqueued = await this.deps.enqueue(
        rule,
        this.drawn(rule, summary, subject, nowMs),
        'synthetic',
      )
      const section = stateSummarySectionOf(subject)
      const refused = enqueued.rows.filter((row) => row.status === 'failed')
      if (refused.length > 0) {
        this.deps.logger.warn('state summary TEST: the notification queue refused rows', {
          meta: { ...meta, failedIds: refused.map((row) => row.id), error: refused[0]?.error },
        })
      }
      rows.push({
        recordId: subject.recordId,
        ...(section !== undefined ? { section } : {}),
        enqueued: enqueued.inserted,
        targetIds: [...enqueued.targetIds],
      })
    }
    this.deps.logger.info('state summary TEST enqueued', {
      meta: {
        ...meta,
        items: summary.itemCount,
        rows: rows.map((row) => `${row.recordId}:${String(row.enqueued)}`),
      },
    })
    return { recordId, split, nothingToReport: false, sections, rows }
  }

  private async collect(
    rule: NcRule | NcRuleInput,
    nowMs: number,
    { isMuted = this.deps.isMuted, services }: NcCollectOptions,
  ): Promise<NcStateSummary> {
    const [nodes] = await Promise.all([this.nodeView(), this.proveUpdates()])
    await this.reconcileCrashLoops()
    const images = 'id' in rule ? await this.imagesHad(rule) : null
    return collectStateSummary({
      rule,
      nowMs,
      isMuted,
      services,
      sources: this.sourcesNow(nodes),
      ...(images !== null
        ? {
            saidImage: (image: NcReleasedImage) =>
              images.recipients.every((targetId) => images.had(targetId, image)),
          }
        : {}),
    })
  }

  /** `null` = nobody was told of any image. An outbox row that cannot be read says "had" (D49). */
  private async imagesHad(rule: NcRule): Promise<NcImagesHad | null> {
    const reads = this.deps.saidImages
    const marked = Object.entries(this.stampStore.images(rule.id))
    if (reads === undefined || marked.length === 0) return null
    const recipients = await reads.recipients(rule)
    if (recipients.length === 0) return null
    const had = new Set<string>()
    const key = (targetId: string, { nodeId, version }: NcReleasedImage): string =>
      JSON.stringify([targetId, nodeId, version])
    for (const [nodeId, { version, rows }] of marked) {
      for (const targetId of recipients) {
        const rowId = rows[targetId]
        if (rowId === undefined) continue
        const verdict = rowId === null ? 'settled' : await saidVerdict(reads.readRow, rowId)
        if (verdict === 'unknown') {
          this.deps.logger.warn('state summary: a message could not be read, its image waits', {
            meta: { ruleId: rule.id, targetId, rowId, nodeId, version },
          })
        }
        if (verdict !== 'owed') had.add(key(targetId, { nodeId, version }))
      }
    }
    return { recipients, had: (targetId, image) => had.has(key(targetId, image)) }
  }

  /**
   * The cameras each recipient of the rule stopped for themselves, among the ones the summary
   * names; `null` = nobody stopped any. A failed read leaves the summary as it is (D49).
   */
  private async stoppedBy(
    rule: NcRule,
    summary: NcStateSummary,
  ): Promise<ReadonlyMap<string, ReadonlySet<number>> | null> {
    const stops = this.deps.deviceStops
    const deviceIds = devicesOfSummary(summary).filter((id) => stops?.isStoppedByAnyone(id))
    if (stops === undefined || deviceIds.length === 0) return null
    try {
      const out = new Map<string, ReadonlySet<number>>()
      for (const targetId of await stops.recipients(rule)) {
        out.set(targetId, await stops.stoppedDevicesOf({ ruleId: rule.id, targetId, deviceIds }))
      }
      return [...out.values()].some((stopped) => stopped.size > 0) ? out : null
    } catch (err) {
      for (const deviceId of deviceIds) {
        this.deps.logger.warn('state summary: who stopped a camera could not be read, it stays', {
          tags: { deviceId },
          meta: { ruleId: rule.id, error: String(err) },
        })
      }
      return null
    }
  }

  /**
   * A recipient who has had an image gets the summary without it, and one who stopped a camera gets
   * it without that camera; one with nothing new left, none.
   */
  private async wordedFor(rule: NcRule, summary: NcStateSummary): Promise<readonly NcWordedFor[]> {
    const images = summary.sections.flatMap(({ items }) => releasedImagesOf(items))
    const known = images.length === 0 ? null : await this.imagesHad(rule)
    const stopped = await this.stoppedBy(rule, summary)
    if (known === null && stopped === null) return [{ summary }]
    const groups = new Map<string, { readonly first: string; readonly only: Set<string> }>()
    for (const targetId of known?.recipients ?? stopped?.keys() ?? []) {
      const had = images.map((image) => (known?.had(targetId, image) === true ? '1' : '0'))
      const silent = [...(stopped?.get(targetId) ?? [])].toSorted((a, b) => a - b)
      const key = `${had.join('')}|${silent.join(',')}`
      const group = groups.get(key) ?? { first: targetId, only: new Set<string>() }
      group.only.add(targetId)
      groups.set(key, group)
    }
    return [...groups.values()]
      .map(({ first, only }) => {
        const unsaid =
          known === null ? summary : withoutImages(summary, (image) => known.had(first, image))
        const heard = withoutDevices(unsaid, stopped?.get(first) ?? new Set())
        // Nothing but stopped cameras: it is queued whole, and the send gate ends the row, so the
        // history says why this person got nothing.
        return { summary: isEmptyStateSummary(heard) ? unsaid : heard, only }
      })
      .filter(({ summary: left, only }) => {
        if (!isEmptyStateSummary(left)) return true
        this.deps.logger.info('state summary: nothing new for some recipients', {
          meta: { ruleId: rule.id, targetIds: [...only] },
        })
        return false
      })
  }

  /** The message `rowId` names these images to this recipient. */
  markImagesSaid(
    ruleId: string,
    targetId: string,
    rowId: string,
    images: readonly NcReleasedImage[],
  ): Promise<void> {
    return this.stampStore.markImages(ruleId, targetId, rowId, images)
  }

  /** The outbox is about to forget old rows: what they say of an image is written down first. */
  async settleSaidImages(): Promise<void> {
    const reads = this.deps.saidImages
    if (reads === undefined) return
    await this.stampStore.settleImages((rowId) => saidVerdict(reads.readRow, rowId))
  }

  /** The rule is deleted. */
  forgetRule(ruleId: string): Promise<void> {
    return this.stampStore.forgetRule(ruleId)
  }

  private sourcesNow(nodes: NcNodeView | null): NcStateSources {
    return stateSources({
      alerts: this.deps.alerts,
      liveness: this.deps.liveness,
      state: () => this.ledger.openRows(),
      lookup: this.deps.lookup,
      devicesAnswered: this.deps.devicesAnswered,
      nodes,
      ...(this.deps.packageName !== undefined ? { packageName: this.deps.packageName } : {}),
      livenessHoldoffMs: this.deps.livenessHoldoffMs,
    })
  }

  /** What is open now, as facts (planning#1667). Sends and stamps nothing. */
  async standing(batteryLowPercent: number): Promise<NcStandingState> {
    return standingStateOf({
      batteryLowPercent,
      alerts: this.deps.alerts(),
      sources: this.sourcesNow(await this.nodeView()),
      nowMs: this.deps.now(),
    })
  }

  /**
   * Close every standing update its node already has (planning#1678): it reached the node with
   * nobody saying so. A preview runs it too, like {@link reconcileCrashLoops}.
   */
  private async proveUpdates(): Promise<void> {
    const prove = this.deps.proveUpdates
    if (prove === undefined) return
    const standing = this.ledger.standingUpdates()
    if (standing.length === 0) return
    const nodesOf = (target: NcStandingUpdate['target']): readonly string[] => [
      ...new Set(standing.filter((row) => row.target === target).map((row) => row.nodeId)),
    ]
    await prove({ addons: nodesOf('addon'), servers: nodesOf('server') })
    const left = new Set(this.ledger.standingUpdates().map((row) => row.key))
    const closed = standing.filter((row) => !left.has(row.key)).map((row) => row.key)
    if (closed.length === 0) return
    this.deps.logger.info('state summary: updates the nodes already have are closed', {
      meta: { closed, left: left.size },
    })
  }

  /**
   * Close every crash-loop row whose runner the runner state says is RUNNING
   * (D708). A preview runs it too: it corrects the ledger's memory, it sends
   * and stamps nothing. A read that fails closes nothing and is logged.
   */
  private async reconcileCrashLoops(): Promise<void> {
    const reads = this.deps.readRunners
    if (reads === undefined) return
    const runners = this.ledger.crashLoopRunners()
    if (runners.length === 0) return
    const answer = await readRunningRunners(reads, runners)
    if (answer.failed.length > 0) {
      this.deps.logger.warn(
        'state summary: the runner state did not answer — crash-looped runners it covers stay reported',
        { meta: { failed: answer.failed, runners: runners.map((runner) => runner.key) } },
      )
    }
    for (const runner of runners) {
      if (!answer.running.has(runner.key)) continue
      this.deps.logger.info(
        'state summary: a crash-looped runner is running again — state closed',
        {
          meta: { key: runner.key, nodeId: runner.nodeId, runnerId: runner.runnerId },
        },
      )
      this.ledger.observeRunnerRunning(runner)
    }
  }

  /** The node directory for one summary, or `null` (logged) when it did not answer. */
  private async nodeView(): Promise<NcNodeView | null> {
    const read = this.deps.readNodes
    if (read === undefined) return null
    try {
      const answer = await read()
      const byId = new Map(answer.nodes.map((node) => [node.id, node]))
      return {
        complete: answer.complete,
        online: (nodeId) => byId.get(nodeId)?.isOnline,
        describe: (nodeId) => {
          const node = byId.get(nodeId)
          if (node === undefined) return undefined
          return { name: node.name ?? node.id }
        },
      }
    } catch (err) {
      this.deps.logger.warn(
        'state summary: the node directory did not answer — node sections unavailable',
        {
          meta: { error: err instanceof Error ? err.message : String(err) },
        },
      )
      return null
    }
  }

  /**
   * The words of a summary. The history of a SINGLE consumable is read first,
   * bounded (planning#1498): the text functions stay pure and take the facts.
   */
  private async word(
    rule: NcRule | NcRuleInput,
    summary: NcStateSummary,
    nowMs: number,
  ): Promise<NcStateSummaryText> {
    const lone = singleConsumableOf(summary)
    const facts = lone === null ? undefined : await this.levelFacts(lone, nowMs)
    const timeZone = this.deps.scheduleSite?.()?.timeZone
    return stateSummaryText({
      texts: this.deps.texts(),
      summary,
      nowMs,
      ...(timeZone !== undefined ? { timeZone } : {}),
      ...(this.deps.resolveName !== undefined ? { resolveName: this.deps.resolveName } : {}),
      ...(lone !== null ? { single: { facts, pinned: pinnedToOneConsumable(rule) } } : {}),
    })
  }

  /**
   * The row with its items drawn. One consumable is a sentence and stays one; a verbatim send is
   * the operator's own wording and gets nothing beside it.
   */
  private drawn(
    rule: NcRule,
    summary: NcStateSummary,
    subject: NcRuleSubject,
    nowMs: number,
  ): NcRuleSubject {
    if (singleConsumableOf(summary) !== null) return subject
    if (systemEventDeliveryModesOf(rule).schedule?.verbatim === true) return subject
    const only = stateSummarySectionOf(subject)
    const timeZone = this.deps.scheduleSite?.()?.timeZone
    const texts = this.deps.texts()
    const drawn = drawnContent({
      logger: this.deps.logger,
      texts,
      meta: { ruleId: rule.id, recordId: subject.recordId },
      blocks: () =>
        stateSummaryBlocks({
          texts,
          nowMs,
          sections: summary.sections.filter(({ id }) => only === undefined || id === only),
          ...(timeZone !== undefined ? { timeZone } : {}),
          ...(this.deps.resolveName !== undefined ? { resolveName: this.deps.resolveName } : {}),
        }),
    })
    return { ...subject, ...drawn }
  }

  /**
   * What the level history says about the one item, or `undefined`. Never
   * longer than the bound, never throws: an error, a missing series or a slow
   * answer is a log line and the sentence falls back to the episode's facts.
   */
  private async levelFacts(
    item: NcStateItem,
    nowMs: number,
  ): Promise<NcConsumableHistoryFacts | undefined> {
    const read = this.deps.readConsumableLevels
    const deviceId = item.subject.deviceId
    const itemKey = item.params['itemKey']
    const form = item.params['form']
    // Only a tank or a product is "empty since" / "refilled"; the others need no history.
    const refilled = form === 'product' || (form === 'tank' && item.params['attention'] !== 'full')
    if (read === undefined || deviceId === undefined || itemKey === undefined || !refilled) {
      return undefined
    }
    const tags = { deviceId }
    const recentFromMs = nowMs - HISTORY_RAW_WINDOW_MS
    const attempt = async (query: NcConsumableLevelQuery): Promise<NcLevelSeries | null> => {
      try {
        return await read(query)
      } catch (err) {
        this.deps.logger.warn('state summary: a consumable level history read failed', {
          tags,
          meta: {
            item: itemKey,
            resolution: query.resolution,
            error: err instanceof Error ? err.message : String(err),
          },
        })
        return null
      }
    }
    const reads = Promise.all([
      attempt({ deviceId, itemKey, fromMs: recentFromMs, toMs: nowMs, resolution: 'raw' }),
      attempt({
        deviceId,
        itemKey,
        fromMs: nowMs - HISTORY_ROLLUP_WINDOW_MS,
        toMs: nowMs,
        resolution: '1h',
      }),
    ])
    const timeoutMs = this.deps.historyTimeoutMs ?? DEFAULT_HISTORY_TIMEOUT_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs)
    })
    try {
      const answer = await Promise.race([reads, deadline])
      if (answer === 'timeout') {
        this.deps.logger.warn('state summary: the level history was too slow — worded without it', {
          tags,
          meta: { item: itemKey, timeoutMs },
        })
        return undefined
      }
      const [recent, older] = answer
      if (recent === null && older === null) {
        this.deps.logger.debug('state summary: no level history for the item — worded without it', {
          tags,
          meta: { item: itemKey },
        })
      }
      return consumableHistoryFacts({ recent, older, recentFromMs, nowMs })
    } finally {
      clearTimeout(timer)
    }
  }

  private async deliver(
    rule: NcRule,
    summary: NcStateSummary,
    window: ClosedWindow,
  ): Promise<number> {
    // The window's END is the moment the summary speaks for: "since" is
    // measured from it, like every other word of the row.
    await this.deps.ensureNames?.()
    let inserted = 0
    const rows: NcEnqueueRowResult[] = []
    for (const worded of await this.wordedFor(rule, summary)) {
      const enqueued = await this.enqueueWindow(rule, worded, window)
      inserted += enqueued.inserted
      rows.push(...enqueued.rows)
    }
    // A refused row must not be stamped as sent: the scheduler retries a throw on the next tick,
    // inside its grace. Rows already stored are duplicates then, so only the refused ones write.
    const settled = this.retry.settle(
      enqueueRetryKey(rule, window.endMs),
      [],
      { inserted, rows },
      this.deps.logger,
      undefined,
      { ruleId: rule.id, windowEndMs: window.endMs },
    )
    if (!settled.done) throw new Error('the notification queue refused part of the summary')
    return inserted
  }

  private async enqueueWindow(
    rule: NcRule,
    { summary, only }: NcWordedFor,
    window: ClosedWindow,
  ): Promise<Pick<NcStateSummaryEnqueued, 'inserted' | 'rows'>> {
    const text = await this.word(rule, summary, window.endMs)
    const subjects = stateSummarySubjects({
      rule,
      summary,
      text,
      window,
      split: systemEventSummarySplitOf(rule),
    })
    if (subjects.length === 0) {
      this.deps.logger.warn('state summary produced no row — not sent', {
        meta: { ruleId: rule.id, sections: text.sections.length },
      })
    }
    let inserted = 0
    const rows: NcEnqueueRowResult[] = []
    for (const subject of subjects) {
      const drawn = this.drawn(rule, summary, subject, window.endMs)
      const enqueued = await this.deps.enqueue(rule, drawn, 'system', only)
      inserted += enqueued.inserted
      rows.push(...enqueued.rows)
    }
    return { inserted, rows }
  }
}
