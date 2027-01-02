/**
 * Hold a rule's deliveries for a few seconds and send one summary when several
 * land in that window (operator, 2026-11-12).
 *
 * The window is per (rule, target). It opens on the first delivery and flushes
 * at first + N seconds — the fixed mode of {@link WindowCoalescer}, the same
 * mechanism the addon-update batch uses in its sliding mode. One item in the
 * window is sent unchanged, only late. Two or more become one state-summary
 * notification, and each held row stays in history as sent, pointing at it.
 *
 * Durability: the rows are written to the outbox immediately, marked held, and
 * the drain will not send them while the mark is there. A restart reloads the
 * pending rows and finishes the window. A stop flushes what is still open, so
 * a shutdown does not wait out the clock. Nothing here gates on a fallible
 * read (D49): the pending map the outbox already holds is the whole input.
 */

import { groupWithinSecOf, type NcRule } from '@dominevo/types'
import type { IScopedLogger } from '@dominevo/types'
import { drawnContent } from './drawn-content.js'
import {
  type GroupWindowSummaryInput,
  groupWindowBlocks,
  groupWindowMemberIds,
  groupWindowRecordId,
  groupWindowSubject,
} from './group-window-summary.js'
import type { NcDeviceNameResolver } from './device-directory.js'
import type { NcIsRowStopped } from './my-device-stop-verdict.js'
import type { NcIsRowSilenced } from './silenced-devices.js'
import type {
  NcOutbox,
  NcOutboxEnqueueInput,
  NcOutboxEntry,
  NcRenderedMemberText,
} from './outbox.js'
import { outboxEntryId } from './outbox-key.js'
import { NC_SYSTEM_DEVICE_ID, type NcRuleSubject } from './rule-engine.js'
import type { NcRuleStore } from './rule-store.js'
import type { NcTextCatalog } from './text-catalog.js'
import { WindowCoalescer } from './window-coalescer.js'

function isHeld(entry: NcOutboxEntry | undefined): entry is NcOutboxEntry {
  return entry !== undefined && entry.payload.groupHold !== undefined
}

const MS_PER_SEC = 1000

export interface NcDeliveryGroupWindowDeps {
  readonly now: () => number
  readonly logger: IScopedLogger
  readonly outbox: NcOutbox
  readonly rules: NcRuleStore
  readonly texts: NcTextCatalog
  readonly isMuted: (deviceId: number) => boolean
  /** Did every person of the row's target stop its camera (planning#1504)? Absent = nobody did. */
  readonly isRowStopped?: NcIsRowStopped
  /**
   * Is the row silenced for its target as a whole, as the send gate would judge it alone (D1352)?
   * Absent = nothing is. A read that fails keeps the row in the list.
   */
  readonly isRowSilenced?: NcIsRowSilenced
  /** The summary rows to commit. Does not write them — {@link NcOutbox.commitGrouped} does. */
  readonly summaryEntries: (
    rule: NcRule,
    subject: NcRuleSubject,
    targetId: string,
  ) => Promise<readonly NcOutboxEnqueueInput[]>
  /** The directory's CURRENT device name; absent = the frozen names only. */
  readonly resolveName?: NcDeviceNameResolver
  /** Warm the directory (bounded) before a window is worded; never throws. */
  readonly ensureNames?: () => Promise<void>
  /**
   * The title and body a folded row would have been sent with, frozen on the
   * row so history shows what it was about. Absent = the row keeps none.
   */
  readonly renderMember?: (entry: NcOutboxEntry) => Promise<NcRenderedMemberText>
  /** Load snoozes and drain. Used when a timer flushes between drain ticks. */
  readonly deliverReady: () => Promise<void>
}

export function groupWindowKey(ruleId: string, targetId: string): string {
  return `${ruleId}\u0000${targetId}`
}

export class NcDeliveryGroupWindow {
  private readonly coalescer: WindowCoalescer<string>
  private chain: Promise<void> = Promise.resolve()

  constructor(private readonly deps: NcDeliveryGroupWindowDeps) {
    this.coalescer = new WindowCoalescer<string>({
      mode: 'fixed',
      delayMs: MS_PER_SEC,
      onFlush: (key, ids) => {
        this.chain = this.chain.then(() => this.flushAndDeliver(key, ids))
      },
      now: deps.now,
    })
  }

  /** Stamp a hold on copies of the entries a matched rule is about to enqueue. */
  hold(rule: NcRule, entries: readonly NcOutboxEnqueueInput[]): readonly NcOutboxEnqueueInput[] {
    const seconds = groupWithinSecOf(rule)
    if (seconds <= 0 || entries.length === 0) return entries
    return entries.map((entry) => this.stamp(rule, entry, seconds * MS_PER_SEC))
  }

  /**
   * Re-arm windows for rows a restart found still pending. Already-due windows
   * flush here; the rest wait out the remainder of their original deadline.
   */
  async recover(entries: readonly NcOutboxEntry[]): Promise<void> {
    const pending = entries.filter((entry) => entry.status === 'pending')
    const claimed = new Set<string>()
    for (const summary of pending) {
      if (summary.payload.groupHold !== undefined) continue
      const members = groupWindowMemberIds(summary.payload.subject.systemEvent?.data)
      if (members === null) continue
      const memberSet = new Set(members)
      const held = pending.filter(
        (entry) =>
          entry.payload.groupHold !== undefined &&
          memberSet.has(entry.id) &&
          entry.ruleId === summary.ruleId &&
          entry.targetId === summary.targetId,
      )
      if (held.length === 0) continue
      await this.settleExisting(summary.id, held)
      for (const entry of held) claimed.add(entry.id)
    }
    for (const entry of pending) {
      if (claimed.has(entry.id)) continue
      const hold = entry.payload.groupHold
      if (hold === undefined) continue
      const summaryId = groupWindowSummaryId(entry.ruleId, entry.targetId, hold.openedAt)
      if (this.deps.outbox.hasEntry(summaryId)) {
        await this.settleExisting(summaryId, [entry])
        claimed.add(entry.id)
        continue
      }
      this.coalescer.adopt(hold.key, entry.id, hold.openedAt, hold.releaseAt)
    }
    await this.flushDue()
  }

  /** Flush every window whose deadline `now` has reached, then any timer flush still running. */
  async flushDue(): Promise<void> {
    const due = this.coalescer.takeDue(this.deps.now())
    for (const batch of due) {
      this.chain = this.chain.then(() => this.flush(batch.key, batch.items))
    }
    await this.chain
  }

  /** A stop: send what is open now, rather than waiting for the clock. */
  async flushAll(): Promise<void> {
    const open = this.coalescer.takeAll()
    for (const batch of open) {
      this.chain = this.chain.then(() => this.flush(batch.key, batch.items))
    }
    await this.chain
  }

  /** Drop the timers and the in-memory buckets. Held rows stay in the outbox. A crash. */
  abandon(): void {
    this.coalescer.dispose()
  }

  private stamp(rule: NcRule, entry: NcOutboxEnqueueInput, delayMs: number): NcOutboxEnqueueInput {
    const key = groupWindowKey(rule.id, entry.targetId)
    const slot = this.coalescer.observe(key, outboxEntryId(entry), delayMs)
    this.deps.logger.info('group window holding a delivery', {
      tags: { deviceId: entry.deviceId },
      meta: {
        ruleId: rule.id,
        targetId: entry.targetId,
        recordId: entry.recordId,
        openedAt: slot.openedAt,
        releaseAt: slot.releaseAt,
      },
    })
    return {
      ...entry,
      payload: {
        ...entry.payload,
        groupHold: { key, openedAt: slot.openedAt, releaseAt: slot.releaseAt },
      },
    }
  }

  private async flushAndDeliver(key: string, ids: readonly string[]): Promise<void> {
    await this.flush(key, ids)
    try {
      await this.deps.deliverReady()
    } catch (err) {
      this.deps.logger.warn('group window flush could not deliver', {
        meta: { key, error: String(err) },
      })
    }
  }

  private async flush(key: string, ids: readonly string[]): Promise<void> {
    try {
      await this.flushHeld(key, ids)
    } catch (err) {
      this.deps.logger.warn('group window flush failed — releasing what is still held', {
        meta: { key, error: String(err) },
      })
      for (const id of ids) await this.deps.outbox.releaseGroupHold(id)
    }
  }

  private async flushHeld(key: string, ids: readonly string[]): Promise<void> {
    const pending = ids.map((id) => this.deps.outbox.getPending(id)).filter(isHeld)
    const audible: NcOutboxEntry[] = []
    let silenced = 0
    for (const entry of pending) {
      if (this.deps.isMuted(entry.deviceId)) {
        this.deps.logger.info('group window left a muted device out', {
          tags: { deviceId: entry.deviceId },
          meta: { ruleId: entry.ruleId, targetId: entry.targetId, recordId: entry.recordId, key },
        })
        await this.deps.outbox.dropHeld(entry.id, 'muted')
        continue
      }
      if ((await this.deps.isRowStopped?.(entry)) === true) {
        // Released alone: the send gate ends it, and the history says why.
        this.deps.logger.info('group window left a stopped camera out for its recipient', {
          tags: { deviceId: entry.deviceId },
          meta: { ruleId: entry.ruleId, targetId: entry.targetId, recordId: entry.recordId, key },
        })
        await this.deps.outbox.releaseGroupHold(entry.id)
        continue
      }
      if (await this.isSilenced(entry, key)) {
        // Released alone, like a stopped camera: the send gate ends it with the window that
        // silenced it, and the history says why.
        this.deps.logger.info('group window left a silenced device out for its recipient', {
          tags: { deviceId: entry.deviceId },
          meta: { ruleId: entry.ruleId, targetId: entry.targetId, recordId: entry.recordId, key },
        })
        await this.deps.outbox.releaseGroupHold(entry.id)
        silenced += 1
        continue
      }
      audible.push(entry)
    }
    if (audible.length === 0) {
      if (silenced > 0) {
        this.deps.logger.info('group window sends no list: every device of it is silenced', {
          meta: { key, reason: 'snooze', silenced },
        })
      }
      return
    }
    const only = audible[0]
    if (audible.length === 1 && only !== undefined) {
      await this.releaseOne(only, key)
      return
    }
    await this.summarise(audible, key, silenced)
  }

  private async isSilenced(entry: NcOutboxEntry, key: string): Promise<boolean> {
    try {
      return (await this.deps.isRowSilenced?.(entry)) === true
    } catch (err) {
      this.deps.logger.warn('group window could not read a silence: the device stays listed', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, targetId: entry.targetId, key, error: String(err) },
      })
      return false
    }
  }

  private async releaseOne(entry: NcOutboxEntry, key: string): Promise<void> {
    this.deps.logger.info('group window releasing a single delivery', {
      tags: { deviceId: entry.deviceId },
      meta: { ruleId: entry.ruleId, targetId: entry.targetId, recordId: entry.recordId, key },
    })
    await this.deps.outbox.releaseGroupHold(entry.id)
  }

  /** A device the summary will word as "unnamed" is said, per device (D391). */
  private logUnnamed(entries: readonly NcOutboxEntry[]): void {
    for (const entry of entries) {
      const deviceId = entry.payload.subject.systemEvent?.deviceId
      if (deviceId === undefined || this.deps.resolveName?.(deviceId) !== undefined) continue
      const frozen = entry.payload.subject.systemEvent?.textParams?.['deviceName']
      if (frozen !== undefined && frozen.trim().length > 0 && frozen !== String(deviceId)) continue
      this.deps.logger.warn(
        'group window words a device as unnamed: no directory name, none frozen',
        {
          tags: { deviceId },
        },
      )
    }
  }

  private async summarise(
    entries: readonly NcOutboxEntry[],
    key: string,
    silencedCount = 0,
  ): Promise<void> {
    const first = entries[0]
    if (first === undefined) return
    const rule = this.deps.rules.get(first.ruleId)
    if (rule === null) {
      for (const entry of entries) await this.releaseOne(entry, key)
      return
    }
    const openedAt = first.payload.groupHold?.openedAt ?? this.deps.now()
    await this.deps.ensureNames?.()
    this.logUnnamed(entries)
    const burst: GroupWindowSummaryInput = {
      rule,
      entries,
      texts: this.deps.texts,
      nowMs: this.deps.now(),
      openedAt,
      targetId: first.targetId,
      ...(silencedCount > 0 ? { silencedCount } : {}),
      ...(this.deps.resolveName !== undefined ? { resolveName: this.deps.resolveName } : {}),
    }
    const worded = groupWindowSubject(burst)
    if (worded === null) {
      for (const entry of entries) await this.releaseOne(entry, key)
      return
    }
    const drawn = drawnContent({
      logger: this.deps.logger,
      texts: this.deps.texts,
      meta: { ruleId: rule.id, targetId: first.targetId, recordId: worded.recordId },
      blocks: () => groupWindowBlocks(burst),
    })
    const subject = { ...worded, ...drawn }
    const inputs = await this.deps.summaryEntries(rule, subject, first.targetId)
    const summaryId = await this.deps.outbox.commitGrouped(
      inputs,
      entries.map((entry) => entry.id),
      await this.renderMembers(entries),
    )
    if (summaryId === null) {
      for (const entry of entries) await this.releaseOne(entry, key)
      return
    }
    for (const entry of entries) {
      this.deps.logger.info('group window folded a delivery into one summary', {
        tags: { deviceId: entry.deviceId },
        meta: {
          ruleId: entry.ruleId,
          targetId: entry.targetId,
          recordId: entry.recordId,
          summaryId,
          key,
        },
      })
    }
  }

  /** The summary row is already durable. Finish the held rows; do not write another. */
  private async settleExisting(summaryId: string, held: readonly NcOutboxEntry[]): Promise<void> {
    for (const entry of held) {
      this.deps.logger.info(
        'group window settled a held delivery into the summary already written',
        {
          tags: { deviceId: entry.deviceId },
          meta: {
            ruleId: entry.ruleId,
            targetId: entry.targetId,
            recordId: entry.recordId,
            summaryId,
          },
        },
      )
      await this.deps.outbox.settleGrouped(
        entry.id,
        summaryId,
        (await this.renderMembers([entry])).get(entry.id),
      )
    }
  }

  /**
   * Each member's own words, so history does not show a blank line for a row
   * the summary replaced. A row that cannot be worded keeps none and is logged:
   * the summary is the notification, and it never waits on a member's text.
   */
  private async renderMembers(
    entries: readonly NcOutboxEntry[],
  ): Promise<ReadonlyMap<string, NcRenderedMemberText>> {
    const out = new Map<string, NcRenderedMemberText>()
    const render = this.deps.renderMember
    if (render === undefined) return out
    for (const entry of entries) {
      try {
        out.set(entry.id, await render(entry))
      } catch (err) {
        this.deps.logger.warn('group window could not word a folded delivery', {
          tags: { deviceId: entry.deviceId },
          meta: {
            ruleId: entry.ruleId,
            recordId: entry.recordId,
            error: err instanceof Error ? err.message : String(err),
          },
        })
      }
    }
    return out
  }
}

function groupWindowSummaryId(ruleId: string, targetId: string, openedAt: number): string {
  return outboxEntryId({
    ruleId,
    targetId,
    deviceId: NC_SYSTEM_DEVICE_ID,
    recordKind: 'system-event',
    recordId: groupWindowRecordId(ruleId, targetId, openedAt),
    payload: { subject: { timestamp: openedAt } },
  })
}
