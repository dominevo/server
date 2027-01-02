/**
 * Extracted from NotificationCenter (buildProvider).
 * The class method forwards private state through {@link RulesProviderHost}.
 */

import { systemBodyKey } from './body-over-content.js'
import { withNotAnswering } from './alarm/alarm-not-answering-text.js'
import { requireCapCaller, requireSignedInPerson } from './cap-caller.js'
import { buildClipRetentionPlan } from './clip-retention-ask.js'
import { guardPatchDetectionAudio, guardRuleDetectionAudio } from './detection-audio-guard.js'
import { guardPatchPackageDelivery, guardRulePackageDelivery } from './package-delivery-guard.js'
import {
  NcDeviceCompatWarnSampler,
  guardPatchDeviceCompat,
  guardRuleDeviceCompat,
} from './device-compat-guard.js'
import { NcDeviceMuteStore } from './device-mute-store.js'
import { guardPatchDevicesExclude, guardRuleDevicesExclude } from './device-scope-guard.js'
import { withGroupPosts } from './group-post-history.js'
import { buildTemplateVars, renderRowTitle } from './dispatcher.js'
import { guardPatchGrouping, guardRuleGrouping } from './grouping-guard.js'
import { guardPatchReplaces, guardRuleReplaces, mayNameFor } from './replaces-guard.js'
import { guardPatchMedia, guardRuleMedia } from './media-guard.js'
import { assertPatchKeepsAddressee, assertRuleHasAddressee } from './nc-actions.js'
import type { NcOutboxEntry, NcOutboxPayload, NcOutboxRecordKind } from './outbox.js'
import { NcOutbox } from './outbox.js'
import { ADDON_RAISE_KIND } from './raise/raise-row.js'
import { withoutSubjectWords } from './audience/concerns.js'
import {
  type MayReadRow,
  mayReadDelivery,
  readableRuleIds,
  type RuleById,
} from './readable-history.js'
import { mayKnowGate } from './service-value-privacy.js'
import { NcRuleActionRunner } from './rule-actions.js'
import { guardPatchFamily, guardRuleFamily } from './rule-family-guard.js'
import { NC_RULE_LAST_RUNS_SCAN_LIMIT, summariseRuleLastRuns } from './rule-last-runs.js'
import { NcRuleStore } from './rule-store.js'
import type { NcSummaryStore } from './summary/summary-store.js'
import type { TimelapseStore } from './timelapse/timelapse-store.js'
import type { NcCalendarEventsStore } from './calendar-events/calendar-events-store.js'
import type { NcDeviceReportStore } from './device-report/device-report-store.js'
import {
  guardPatchSystemEventDelivery,
  guardRuleSystemEventDelivery,
} from './rule-summary-guard.js'
import type { ActionStepsOf } from './snooze-exempt.js'
import { guardPatchSensorDwell, guardRuleSensorDwell } from './sensor-dwell-guard.js'
import { guardPatchSensorTransition, guardRuleSensorTransition } from './sensor-transition-guard.js'
import { NcSnoozeStore } from './snooze-store.js'
import type { NcMyDeviceStopStore } from './my-device-stop-store.js'
import { NcStateSummaryService } from './state-summary/state-summary-service.js'
import { servedTemplateDefaults } from './template-defaults.js'
import { previewTemplate } from './template-preview.js'
import { NcTextCatalog } from './text-catalog.js'
import type {
  INotificationRulesProvider,
  NcMintDeviceCommandButtonsInput,
  NcMintDeviceCommandButtonsResult,
  NcProduceTestMediaInput,
  NcPushActionInput,
  NcPushActionResult,
  NcProduceTestMediaResult,
  IScopedLogger,
  NcAlarmConfig,
  NcAlarmProfilesView,
  NcAlarmSensors,
  NcAlarmSensorsInput,
  NcAlarmSettingsPatch,
  NcHistoryEntry,
  NcRule,
  NcRuleInput,
  NcSnooze,
  NcSnoozeInput,
  NcTestResult,
  NcRuleTagsEntry,
  NcTaggedRuleKind,
} from '@dominevo/types'
import { rowActionMethods } from './row-actions.js'
import type { NcSnoozeOwnerRead } from './dispatcher.js'
import {
  callerMayView,
  forbiddenError,
  isStampedAs,
  NC_CONDITION_CATALOG,
  NC_TAXONOMY,
  SERVICE_MENTIONS_CALLER,
  servedTemplateVars,
  serviceMentionsOf,
} from '@dominevo/types'
import { randomUUID } from 'node:crypto'
import type { NcAlarmPanelPort, NotificationCenterDeps } from './index.js'
import {
  assertServiceGateOwner,
  guardPatchServiceValue,
  guardServiceValue,
  primeServiceValue,
} from './service-value-guard.js'
import type { NcServiceValueCache } from './service-value-cache.js'

/**
 * Project a durable outbox row onto a delivery-history entry (the cap
 * contract). History is a VIEW — this is the ONLY mapping; there is no
 * separate history collection to write, so a row and its history entry can
 * never disagree. `ruleName` + `subject` come from the intent snapshot
 * frozen at enqueue; `error` surfaces only on a dead row (`lastError`).
 */
export function historyRecordKind(kind: NcOutboxRecordKind): NcHistoryEntry['recordKind'] {
  if (kind === 'audio-event' || kind === 'audio-window') return 'object-event'
  if (
    kind === 'timelapse' ||
    kind === 'ai-summary' ||
    kind === 'calendar-events' ||
    kind === 'device-report' ||
    kind === ADDON_RAISE_KIND
  ) {
    return 'system-event'
  }
  return kind
}
/**
 * The system-event half of a history row, in the CAP's shape.
 *
 * The cap contract (`NcHistoryEntry`, frozen in `@dominevo/types`) wants a
 * title and a body, and a row written since the text catalog carries keys
 * instead. So history resolves them through the SAME catalog the delivery used
 * — history must read as what the operator was actually sent, and a page that
 * showed a key while the phone showed a sentence would be a second vocabulary
 * to keep in step. A pre-catalog row falls back to the pair frozen on it.
 */
export function historySystemEvent(
  texts: NcTextCatalog,
  entry: NcOutboxEntry,
  systemEvent: NonNullable<NcOutboxPayload['subject']['systemEvent']>,
): NonNullable<NcHistoryEntry['subject']['systemEvent']> {
  // The SAME variables the dispatcher rendered with (D708): the frozen params
  // alone lack `{{rule}}` (and every other row-level variable), so a summary
  // the phone titled "Stato: 17" read ": 17" here. No device name and no zone
  // labels are looked up — a system row's frozen params carry its names.
  const vars = buildTemplateVars(texts, entry, '', [])
  // The COUNT the row froze, exactly as the dispatcher uses it. Without it the
  // history read every pluralised sentence as its `other` variant, so a row a
  // phone showed as "the porch window is open" appeared in history as
  // "1 sensors are open" — one row, two sentences.
  const count = systemEvent.textCount
  const resolve = (key: string | undefined, frozen: string | undefined): string => {
    if (key !== undefined && texts.has(key)) {
      return texts.text({ key, vars, ...(count !== undefined ? { count } : {}) })
    }
    return frozen ?? ''
  }
  return {
    kind: systemEvent.kind,
    subject: systemEvent.subject,
    // The title exactly as it was SENT: authored template, catalog key, frozen.
    title: renderRowTitle(texts, entry, vars),
    body: withNotAnswering({
      texts,
      body: resolve(systemBodyKey(texts, systemEvent), systemEvent.body),
      kind: systemEvent.kind,
      devices: systemEvent.notAnswering,
      atMs: entry.payload.subject.timestamp,
    }),
    data: { ...systemEvent.data },
  }
}
/**
 * Why a row was not sent, as history shows it. A raised row a gate silenced ends `sent` with
 * nothing leaving: it reads "suppressed: <why>" so the page never shows it as delivered.
 */
function historyError(entry: NcOutboxEntry): Pick<NcHistoryEntry, 'error'> {
  if (entry.lastError !== undefined) return { error: entry.lastError }
  const suppressed = entry.payload.suppressed
  return suppressed === undefined ? {} : { error: `suppressed: ${suppressed}` }
}

export function outboxEntryToHistory(texts: NcTextCatalog, entry: NcOutboxEntry): NcHistoryEntry {
  const s = entry.payload.subject
  return {
    id: entry.id,
    ruleId: entry.ruleId,
    ruleName: entry.payload.ruleName,
    // Cap-facing downgrade, same reason as `recordKind` below: `NcDelivery` is
    // FROZEN and carries no `timelapse` member. A scheduled timelapse is the
    // one NC notification that fires on a schedule boundary rather than on a
    // persisted record, which is exactly what `system-event` already means to
    // this enum. The durable row keeps `delivery: 'timelapse'`.
    delivery:
      entry.payload.delivery === 'timelapse' ||
      entry.payload.delivery === 'ai-summary' ||
      entry.payload.delivery === 'calendar-events' ||
      entry.payload.delivery === 'device-report' ||
      entry.payload.delivery === ADDON_RAISE_KIND
        ? 'system-event'
        : entry.payload.delivery,
    targetId: entry.targetId,
    deviceId: entry.deviceId,
    // Cap-facing downgrade: `audio-event` and `timelapse` are internal record
    // kinds not carried by `NcHistoryRecordKindSchema`. Project `audio-event`
    // to `object-event` (its `immediate`-delivery sibling) and `timelapse` to
    // `system-event` (its boundary-fired sibling) so the baked history router
    // accepts the row train-free; the durable outbox row keeps the true kind.
    // The subject `className` (`audio-<id>` / `timelapse`) still identifies it
    // in history.
    recordKind: historyRecordKind(entry.recordKind),
    recordId: entry.recordId,
    ...(entry.trackId !== undefined ? { trackId: entry.trackId } : {}),
    status: entry.status,
    attempts: entry.attempts,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    ...historyError(entry),
    subject: {
      className: s.className,
      ...(s.label !== undefined ? { label: s.label } : {}),
      ...(s.confidence !== undefined ? { confidence: s.confidence } : {}),
      zones: [...s.zones],
      timestamp: s.timestamp,
      ...(s.systemEvent !== undefined
        ? { systemEvent: historySystemEvent(texts, entry, s.systemEvent) }
        : {}),
    },
    // A reference, never the bytes — see `NcOutboxPayload.artifactIds`. Only
    // present when the delivery actually indexed something.
    ...(entry.payload.artifactIds !== undefined && entry.payload.artifactIds.length > 0
      ? { artifactIds: [...entry.payload.artifactIds] }
      : {}),
    ...(entry.payload.attachments !== undefined && entry.payload.attachments.length > 0
      ? { attachments: entry.payload.attachments.map((a) => ({ ...a })) }
      : {}),
    // A raised row's words are frozen at raise: a late or cancelled one still shows them.
    ...(entry.payload.renderedTitle !== undefined
      ? { title: entry.payload.renderedTitle }
      : entry.payload.raise !== undefined
        ? { title: entry.payload.raise.title }
        : {}),
    ...(entry.payload.renderedBody !== undefined
      ? { body: entry.payload.renderedBody }
      : entry.payload.raise !== undefined
        ? { body: entry.payload.raise.body }
        : {}),
    ...(entry.payload.groupedInto !== undefined ? { groupedInto: entry.payload.groupedInto } : {}),
    ...(entry.payload.replacedBy !== undefined
      ? {
          replacedBy: {
            ruleId: entry.payload.replacedBy.ruleId,
            ruleName: entry.payload.replacedBy.ruleName,
          },
        }
      : {}),
    ...(entry.payload.stoppedByRecipient === true ? { stoppedByRecipient: true } : {}),
    ...(entry.payload.stoppedMembers !== undefined
      ? { stoppedTargetIds: entry.payload.stoppedMembers.map(({ targetId }) => targetId) }
      : {}),
    ...(entry.payload.liveOmitted !== undefined ? { liveOmitted: entry.payload.liveOmitted } : {}),
  }
}
/**
 * The server-derived caller of a snooze operation. Never client-trusted — the
 * hub router injects it for a `caller: 'required'` method, and the `nc.*`
 * bridge resolves it fail-closed.
 */
export interface NcSnoozeCaller {
  readonly userId: string
  readonly isAdmin: boolean
}

export interface RulesProviderHost {
  readonly actionRunner: NcRuleActionRunner | null
  /** Re-read the Actions list: a rule that names an Action just made must see its steps. */
  refreshActions(): Promise<void>
  /** Resolves an Action id to its steps (alarm membership at save). */
  readonly actionStepsOf?: ActionStepsOf
  alarmConfig(): Promise<NcAlarmConfig>
  alarmSensors(input: NcAlarmSensorsInput): Promise<NcAlarmSensors>
  cancelSnooze(snoozeId: string, caller: NcSnoozeCaller): Promise<void>
  createSnooze(input: NcSnoozeInput, caller: NcSnoozeCaller): Promise<NcSnooze>
  readonly deps: NotificationCenterDeps
  readonly deviceCompatWarnSampler: NcDeviceCompatWarnSampler
  readonly serviceValues: NcServiceValueCache
  deviceIdForRuleActions(rule: NcRule): number
  readonly deviceMutes: NcDeviceMuteStore
  readonly myDeviceStops: NcMyDeviceStopStore
  /** Is this a device of the hub? `null` = the devices could not be read. */
  isDevice(deviceId: number): Promise<boolean | null>
  dryRun(rule: NcRuleInput, lookbackMinutes: number): Promise<readonly NcTestResult[]>
  readonly logger: IScopedLogger
  mutateAlarmProfile(
    run: (panel: NcAlarmPanelPort) => Promise<NcAlarmProfilesView>,
  ): Promise<NcAlarmConfig>
  readonly now: () => number
  readonly outbox: NcOutbox
  readonly rules: NcRuleStore
  /** The scheduled producers' stores — they carry tags too (D1054). */
  readonly producerRules: NcProducerRuleStores
  setAlarmConfig(patch: NcAlarmSettingsPatch): Promise<NcAlarmConfig>
  readonly snoozes: NcSnoozeStore
  readonly stateSummary: NcStateSummaryService
  /** The cluster's low-battery threshold, as the alerts judge with it now. */
  readonly batteryLowPercent: () => number
  readonly texts: NcTextCatalog
  validateTargetRefs(targetIds: readonly string[]): Promise<void>
  /** Buttons for a notification sent outside a rule (D1155). */
  mintDeviceCommandButtons(
    input: NcMintDeviceCommandButtonsInput,
  ): Promise<NcMintDeviceCommandButtonsResult>
  /** The media of one camera, now, as links for a test notification. */
  produceTestMedia(input: NcProduceTestMediaInput): Promise<NcProduceTestMediaResult>
  /** One typed push action of a delivered notification, for the person the route verified. */
  applyPushAction(input: NcPushActionInput): Promise<NcPushActionResult>
  snoozeOwnerOf(targetId: string): Promise<NcSnoozeOwnerRead>
}

/** The summary, timelapse, calendar-events and device-report stores, as the tags read needs them. */
export interface NcProducerRuleStores {
  readonly summaries: NcSummaryStore
  readonly timelapses: TimelapseStore
  readonly calendarEvents: NcCalendarEventsStore
  readonly deviceReports: NcDeviceReportStore
}

/** Every rule of every kind with its tags — the `tags` cap's one read. */
function listRuleTagsOf(host: RulesProviderHost): NcRuleTagsEntry[] {
  const entry = (
    kind: NcTaggedRuleKind,
    rule: {
      readonly id: string
      readonly tags?: readonly string[]
      readonly tagIds?: readonly string[]
    },
  ): NcRuleTagsEntry => ({
    kind,
    ruleId: rule.id,
    tags: [...(rule.tags ?? [])],
    tagIds: [...(rule.tagIds ?? [])],
  })
  const p = host.producerRules
  return [
    ...host.rules.list().map((r) => entry('event', r)),
    ...p.summaries.list().map((r) => entry('summary', r)),
    ...p.timelapses.list().map((r) => entry('timelapse', r)),
    ...p.calendarEvents.list().map((r) => entry('calendar-events', r)),
    ...p.deviceReports.list().map((r) => entry('device-report', r)),
  ]
}

/** Replace one rule's tags in the store its kind names; answers what was stored. */
async function setRuleTagsOf(
  host: RulesProviderHost,
  kind: NcTaggedRuleKind,
  ruleId: string,
  tags: readonly string[],
  tagIds: readonly string[] | undefined,
): Promise<readonly string[]> {
  const p = host.producerRules
  switch (kind) {
    case 'event':
      return (await host.rules.setTags(ruleId, tags, tagIds)).tags ?? []
    case 'summary':
      return (await p.summaries.setTags(ruleId, tags, tagIds)).tags ?? []
    case 'timelapse':
      return (await p.timelapses.setTags(ruleId, tags, tagIds)).tags ?? []
    case 'calendar-events':
      return (await p.calendarEvents.setTags(ruleId, tags, tagIds)).tags ?? []
    case 'device-report':
      return (await p.deviceReports.setTags(ruleId, tags, tagIds)).tags ?? []
  }
}

export function buildProvider(host: RulesProviderHost): INotificationRulesProvider {
  const ruleOf: RuleById = (id) => host.rules.get(id)
  /** The delivery rows this caller may be told of; one nobody named is told of no person's own. */
  const readableTo =
    (caller: { readonly userId: string } | undefined): MayReadRow =>
    (row) =>
      mayReadDelivery(row, caller?.userId ?? null, ruleOf)
  /**
   * THE edit of a rule: every guard, then the write. `mayReplace` is asked about the rule as it is
   * stored at the write itself, after every await: it throws to refuse.
   */
  const editRule = async (
    { ruleId, patch, clear, caller }: Parameters<INotificationRulesProvider['updateRule']>[0],
    mayReplace: (stored: NcRule) => void = () => undefined,
  ): Promise<{ readonly rule: NcRule }> => {
    if (patch.targets !== undefined) {
      await host.validateTargetRefs(patch.targets.map((t) => t.targetId))
    }
    if (patch.actions !== undefined) await host.refreshActions()
    // One authority for the addressee invariant (shared with nc.updateRule).
    const existing = host.rules.get(ruleId)
    assertPatchKeepsAddressee(existing, patch, clear ?? [])
    // ...and for the D637 family invariant, judged on the MERGED rule.
    guardPatchFamily(existing, patch, { logger: host.logger, by: caller.userId, ruleId })
    guardPatchSensorTransition(existing, patch, {
      logger: host.logger,
      by: caller.userId,
      ruleId,
    })
    guardPatchSensorDwell(existing, patch, {
      logger: host.logger,
      by: caller.userId,
      ruleId,
      ...(host.actionStepsOf !== undefined ? { actionStepsOf: host.actionStepsOf } : {}),
    })
    guardPatchDetectionAudio(existing, patch, {
      logger: host.logger,
      by: caller.userId,
      ruleId,
    })
    guardPatchPackageDelivery(existing, patch, {
      logger: host.logger,
      by: caller.userId,
      ruleId,
    })
    // D692: the MERGED rule, `clear` included (shared with nc.updateRule).
    guardPatchGrouping(existing, patch, clear ?? [], {
      logger: host.logger,
      by: caller.userId,
      ruleId,
    })
    guardPatchReplaces(
      existing ?? undefined,
      patch,
      clear ?? [],
      { logger: host.logger, by: caller.userId, ruleId },
      host.rules.list(),
      mayNameFor(caller, host.rules.list()),
    )
    guardPatchMedia(existing, patch, { logger: host.logger, by: caller.userId, ruleId })
    guardPatchDevicesExclude(existing, patch, {
      logger: host.logger,
      by: caller.userId,
      ruleId,
    })
    await guardPatchDeviceCompat(existing, patch, {
      logger: host.logger,
      by: caller.userId,
      ruleId,
      listDeviceIdsByCaps: host.deps.listDeviceIdsByCaps,
      sampler: host.deviceCompatWarnSampler,
    })
    await guardPatchServiceValue(
      // without what is dropped below
      { existing, patch: { ...patch, disabledTargetIds: undefined }, clear: clear ?? [] },
      { logger: host.logger, by: caller.userId, ruleId, serviceValues: host.serviceValues },
    )
    guardPatchSystemEventDelivery(existing, patch, clear ?? [], {
      logger: host.logger,
      by: caller.userId,
      ruleId,
    })
    // Strip the persisted-only `disabledTargetIds` from an admin patch: the
    // per-target opt-out set is toggled ONLY via the owner-checked
    // `setRuleTargetEnabled` path, so a stale full-object patch (which the
    // widened NcRulePatchSchema now accepts for the store-internal path)
    // must never clobber it. Restores the structural persisted-only
    // guarantee (A3 MEDIUM-1).
    const { disabledTargetIds: _optOut, ...safePatch } = patch
    const updated = await host.rules.update(ruleId, safePatch, clear ?? [], (stored) => {
      mayReplace(stored)
      assertServiceGateOwner(
        { existing: stored, patch: safePatch, clear: clear ?? [] },
        caller.userId,
      )
    })
    host.logger.info('notification rule updated', {
      meta: {
        ruleId,
        by: caller.userId,
        ...(clear && clear.length > 0 ? { cleared: clear } : {}),
      },
    })
    return { rule: updated }
  }

  const provider: INotificationRulesProvider = {
    listRules: async () => ({ rules: [...host.rules.list()] }),
    listServiceMentions: async (input) => {
      if (!isStampedAs(input, SERVICE_MENTIONS_CALLER)) {
        throw forbiddenError('only the services door asks what names a service')
      }
      return {
        mentions: host.rules
          .list()
          .flatMap(({ id, name, conditions: { serviceValue } }) =>
            serviceMentionsOf(
              { kind: 'notification-rule', id, name },
              serviceValue === undefined ? [] : [serviceValue.ref],
              input.service,
            ),
          ),
        // `null` = no load has read the rows yet
        unread: host.rules.skippedRows()?.length === 0 ? [] : ['notification-rule'],
      }
    },
    // The proactive half of the clip ring (see `clip-retention-ask.ts`).
    // Cheap and pure — it reads the rule mirror this process already holds,
    // and every node's stream broker polls it on its own catalog reconcile
    // tick, so a rule created here reaches every ring within that tick
    // (D8: reconcile over events, bounded staleness, never wrongness).
    getClipRetentionAsks: async () =>
      buildClipRetentionPlan(host.rules.list(), host.rules.isLoaded()),
    getRule: async ({ ruleId }) => ({ rule: host.rules.get(ruleId) }),
    createRule: async ({ rule, caller }) => {
      assertRuleHasAddressee(rule.targets, rule.targetUsers)
      // One authority for the D637 family invariant (shared with nc.createRule).
      guardRuleFamily(rule, { logger: host.logger, by: caller.userId })
      // D640: a sensor edge belongs to a device-event rule (shared with nc.createRule).
      guardRuleSensorTransition(rule, { logger: host.logger, by: caller.userId })
      guardRuleSensorDwell(rule, {
        logger: host.logger,
        by: caller.userId,
        ...(host.actionStepsOf !== undefined ? { actionStepsOf: host.actionStepsOf } : {}),
      })
      // D690: a detection rule names no sound (shared with nc.createRule).
      guardRuleDetectionAudio(rule, { logger: host.logger, by: caller.userId })
      guardRulePackageDelivery(rule, { logger: host.logger, by: caller.userId })
      // D692: only an immediate detection rule may be grouped (shared with nc.createRule).
      guardRuleGrouping(rule, { logger: host.logger, by: caller.userId })
      guardRuleReplaces(
        rule,
        { logger: host.logger, by: caller.userId },
        host.rules.list(),
        mayNameFor(caller, host.rules.list()),
      )
      // D897: the picture mode and the trigger-zone flag the rule can honour.
      guardRuleMedia(rule, { logger: host.logger, by: caller.userId })
      // D641: a device exclusion belongs where `devices` does (shared with nc.createRule).
      guardRuleDevicesExclude(rule, { logger: host.logger, by: caller.userId })
      // Operator ruling 2026-10-01: every included device can actually
      // produce this rule kind's subject.
      await guardRuleDeviceCompat(rule, {
        logger: host.logger,
        by: caller.userId,
        listDeviceIdsByCaps: host.deps.listDeviceIdsByCaps,
        sampler: host.deviceCompatWarnSampler,
      })
      await guardServiceValue(
        { condition: rule.conditions.serviceValue, ownerUserId: rule.ownerUserId },
        { logger: host.logger, by: caller.userId, serviceValues: host.serviceValues },
      )
      // D647: a scheduled summary belongs to device-events / system rules only.
      guardRuleSystemEventDelivery(rule, { logger: host.logger, by: caller.userId })
      await host.validateTargetRefs(rule.targets.map((t) => t.targetId))
      // The alarm-membership and snooze-exemption answers read the Actions mirror (D49: a
      // rule saved against an Action the mirror has not seen must not be judged by silence).
      if (rule.actions !== undefined) await host.refreshActions()
      const created = await host.rules.create(rule, caller.userId)
      host.logger.info('notification rule created', {
        meta: { ruleId: created.id, name: created.name, by: caller.userId },
      })
      return { rule: created }
    },
    updateRule: (input) => editRule(input),
    deleteRule: async ({ ruleId }) => {
      await host.rules.delete(ruleId)
      await host.stateSummary.forgetRule(ruleId)
      await host.outbox.cancelRule(ruleId).catch((err: unknown) => {
        host.logger.warn('notification rule deliveries left pending by a delete', {
          meta: { ruleId, error: String(err) },
        })
      })
      return { success: true }
    },
    setRuleEnabled: async ({ ruleId, enabled }) => {
      // a rule that is off is not watched: read what it waits on before the first event meets it
      if (enabled) await primeServiceValue(host.rules.get(ruleId), host.serviceValues)
      const updated = await host.rules.setEnabled(ruleId, enabled)
      const actionIds = enabled ? updated.actions?.onActivation : updated.actions?.onDeactivation
      if (actionIds !== undefined && actionIds.length > 0 && host.actionRunner !== null) {
        void host.actionRunner.runHook({
          ruleId: updated.id,
          ruleName: updated.name,
          deviceId: host.deviceIdForRuleActions(updated),
          actionIds,
          fire: { ruleId: updated.id, rule: updated.name },
        })
      }
      return { success: true }
    },
    // D1054: every rule kind carries tags; the `tags` cap reads and rewrites
    // them here, one store per kind.
    listRuleTags: async () => ({ rules: listRuleTagsOf(host) }),
    setRuleTags: async ({ kind, ruleId, tags, tagIds }) => {
      const stored = await setRuleTagsOf(host, kind, ruleId, tags, tagIds)
      host.logger.info('notification rule tags set', { meta: { kind, ruleId, tags: stored } })
      return { success: true }
    },
    testRule: async ({ rule, lookbackMinutes }) => ({
      results: [...(await host.dryRun(rule, lookbackMinutes))],
    }),
    // The state summary this rule (saved or a draft) would send NOW (D647).
    // RAM only; sends and stamps nothing.
    previewStateSummary: async ({ rule }) => host.stateSummary.preview(rule),
    getStandingState: async () => host.stateSummary.standing(host.batteryLowPercent()),
    // `taxonomy` is what turns every list condition from a free-text box into
    // a grouped picker. It was already served on the `nc.*` bridge action;
    // serving it here too is what lets the admin UI, which reaches the cap,
    // stop asking operators to type `person` from memory.
    getConditionCatalog: async () => ({
      catalog: [...NC_CONDITION_CATALOG],
      taxonomy: NC_TAXONOMY,
    }),
    // The SERVED catalog (D642): kinds the installed viewers cannot parse are held back.
    getTemplateCatalog: async () => ({
      vars: servedTemplateVars(),
      defaults: servedTemplateDefaults(host.texts),
    }),
    previewTemplate: async (input) => previewTemplate(host.texts, input),
    mintDeviceCommandButtons: async ({ targetId, buttons }) =>
      host.mintDeviceCommandButtons({ targetId, buttons }),
    produceTestMedia: async ({ cameraDeviceId, kinds, audienceUserId, liveUserId }) =>
      host.produceTestMedia({
        cameraDeviceId,
        kinds,
        ...(audienceUserId !== undefined ? { audienceUserId } : {}),
        ...(liveUserId !== undefined ? { liveUserId } : {}),
      }),
    applyPushAction: async (input) => host.applyPushAction(input),
    // No reader is named here, so a row about what an addon limits is shown without its words.
    // A caller nobody named (the hub's own work, a token without a person) is not told of the rows
    // that are one person's alone (`readable-history.ts`).
    getHistory: async ({ filter, caller }) => {
      const mayRead = readableTo(caller)
      if (filter.trackIds !== undefined) {
        if (filter.deviceId === undefined) throw new Error('getHistory: trackIds needs a deviceId')
        const read = await host.outbox.queryTrackHistory(filter.deviceId, filter.trackIds, mayRead)
        const tracked: NcHistoryEntry[] = []
        for (const entry of read.entries) {
          try {
            const item = outboxEntryToHistory(host.texts, withoutSubjectWords(entry))
            if (
              (filter.ruleId === undefined || item.ruleId === filter.ruleId) &&
              (filter.status === undefined || item.status === filter.status) &&
              (filter.since === undefined || item.createdAt >= filter.since) &&
              (filter.until === undefined || item.createdAt <= filter.until)
            ) {
              tracked.push(item)
            }
          } catch {
            host.logger.debug('getHistory: skipping malformed outbox row', {
              tags: { deviceId: entry.deviceId },
              meta: { id: entry.id },
            })
          }
        }
        const windowMs = (await host.deps.pruneWindows()).outboxMs
        // A scan that stopped at its ceiling knows nothing older than the oldest row it read; a
        // complete scan knows everything the retention sweep has not removed.
        const historyFrom = read.truncated
          ? read.oldestScanned
          : windowMs !== null
            ? host.now() - windowMs
            : null
        return {
          entries: tracked.slice(0, filter.limit),
          trackHistory: { historyFrom, truncated: read.truncated },
        }
      }
      // Naming a rule this caller is not told of asks nothing: none of its rows is theirs to read.
      if (
        filter.ruleId !== undefined &&
        readableRuleIds([filter.ruleId], caller?.userId ?? null, ruleOf).length === 0
      ) {
        return { entries: [] }
      }
      const entries = await host.outbox.queryHistory(
        {
          ...(filter.ruleId !== undefined ? { ruleId: filter.ruleId } : {}),
          ...(filter.deviceId !== undefined ? { deviceId: filter.deviceId } : {}),
          ...(filter.status !== undefined ? { status: filter.status } : {}),
          ...(filter.since !== undefined ? { since: filter.since } : {}),
          ...(filter.until !== undefined ? { until: filter.until } : {}),
          limit: filter.limit,
        },
        mayRead,
      )
      // Per-row guard (review MEDIUM): rowToEntry validates only top-level
      // fields, so one corrupt/partial payload (missing subject/zones) would
      // otherwise throw and fail the WHOLE history page. Skip malformed rows
      // — mirrors rowToEntry's own null-return discipline.
      const mapped: NcHistoryEntry[] = []
      for (const entry of entries) {
        try {
          mapped.push(outboxEntryToHistory(host.texts, withoutSubjectWords(entry)))
        } catch {
          host.logger.debug('getHistory: skipping malformed outbox row', {
            meta: { id: entry.id },
          })
        }
      }
      // The admin History page also lists what was posted to a group from outside (no rule, no camera).
      const merged = await withGroupPosts(
        host.deps.listGroupPosts,
        host.logger,
        { userId: 'admin', all: true },
        { entries: mapped, truncated: false },
        {
          ...(filter.ruleId !== undefined ? { ruleIds: [filter.ruleId] } : {}),
          ...(filter.deviceId !== undefined ? { deviceIds: [filter.deviceId] } : {}),
          ...(filter.status !== undefined ? { statuses: [filter.status] } : {}),
          ...(filter.since !== undefined ? { since: filter.since } : {}),
          ...(filter.until !== undefined ? { until: filter.until } : {}),
          limit: filter.limit,
        },
        'getHistory',
      )
      return { entries: [...merged.entries] }
    },
    // ONE bounded read of the outbox, never a `getHistory` per rule — see
    // `rule-last-runs.ts`. The window is the prune window read NOW, so the
    // horizon the answer names is the one the outbox is actually kept for.
    getRuleLastRuns: async ({ caller }) => {
      const userId = caller?.userId ?? null
      const now = host.now()
      const windowMs = (await host.deps.pruneWindows()).outboxMs
      const read = await host.outbox.queryLastRunRows(
        windowMs !== null ? now - windowMs : null,
        NC_RULE_LAST_RUNS_SCAN_LIMIT,
        readableTo(caller),
      )
      const withheld = host.rules
        .list()
        .filter((rule) => !mayKnowGate(rule, userId))
        .map(({ id }) => id)
      return {
        ...summariseRuleLastRuns(read, { now, windowMs }),
        ...(withheld.length === 0 ? {} : { withheld }),
      }
    },
    resolveArtifactUrl: async ({ artifactId }) => ({
      url: (await host.deps.resolveArtifactUrl?.(artifactId)) ?? null,
    }),

    listDeviceMutes: async () => ({ mutedDeviceIds: host.deviceMutes.listMuted() }),
    setDeviceMuted: async ({ deviceId, muted }) => {
      await host.deviceMutes.setMuted(deviceId, muted)
      // An indefinite silence that leaves no record is the failure this
      // whole surface exists to remove — both directions are logged.
      host.logger.info(muted ? 'camera notifications MUTED' : 'camera notifications unmuted', {
        tags: { deviceId },
        meta: { mutedCameras: host.deviceMutes.listMuted().length },
      })
      return { success: true as const }
    },

    listMyDeviceStops: async ({ caller }) => {
      const who = requireSignedInPerson('listMyDeviceStops', caller)
      const visible = (ids: readonly number[]): readonly number[] =>
        ids.filter((deviceId) => callerMayView(who, deviceId))
      return {
        stoppedDeviceIds: visible(await host.myDeviceStops.listFor(who.userId)),
        mutedForAllDeviceIds: visible(host.deviceMutes.listMuted()),
      }
    },
    setMyDeviceStop: async ({ deviceId, stopped, caller }) => {
      const who = requireSignedInPerson('setMyDeviceStop', caller)
      if (!callerMayView(who, deviceId)) throw forbiddenError(`device ${deviceId} is not available`)
      // Ending a stop is always allowed; a stop of what is not a device would only look like one.
      const known = stopped ? await host.isDevice(deviceId) : true
      if (known === null) throw new Error('the devices could not be read: try again in a moment')
      if (!known) throw forbiddenError(`device ${deviceId} is not available`)
      await host.myDeviceStops.set(who.userId, deviceId, stopped)
      host.logger.info(
        stopped
          ? 'a person stopped the notifications of a camera for themselves'
          : 'a person started the notifications of a camera again for themselves',
        { tags: { deviceId }, meta: { userId: who.userId } },
      )
      return { success: true as const }
    },

    listSnoozes: async ({ caller }) => {
      const who = requireCapCaller('listSnoozes', caller)
      return { snoozes: [...host.snoozes.listVisibleTo(who.userId, who.isAdmin)] }
    },
    createSnooze: async ({ snooze, caller }) => ({
      snooze: await host.createSnooze(snooze, requireCapCaller('createSnooze', caller)),
    }),
    ...rowActionMethods(host, editRule),
    cancelSnooze: async ({ snoozeId, caller }) => {
      await host.cancelSnooze(snoozeId, requireCapCaller('cancelSnooze', caller))
      return { success: true }
    },

    getAlarmConfig: async () => host.alarmConfig(),
    getAlarmSensors: async (input) => host.alarmSensors(input),
    setAlarmConfig: async ({ patch }) => host.setAlarmConfig(patch),
    createAlarmProfile: async ({ name, cloneFromId }) =>
      host.mutateAlarmProfile((panel) =>
        panel.createProfile({
          name,
          newId: randomUUID(),
          source:
            cloneFromId === undefined
              ? { kind: 'defaults' }
              : { kind: 'clone', fromId: cloneFromId },
        }),
      ),
    renameAlarmProfile: async ({ id, name }) =>
      host.mutateAlarmProfile((panel) => panel.renameProfile(id, name)),
    deleteAlarmProfile: async ({ id }) =>
      host.mutateAlarmProfile((panel) => panel.deleteProfile(id)),
    activateAlarmProfile: async ({ id }) =>
      host.mutateAlarmProfile((panel) => panel.activateProfile(id)),
  }
  return provider
}
