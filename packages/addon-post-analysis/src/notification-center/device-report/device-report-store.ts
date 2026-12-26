/**
 * Durable device-report rule set — the calendar-events store's twin over the
 * `notification-center/device-report-rules` record kind. Owner stamp:
 * `pipeline-analytics` (the hosting addon).
 *
 * In-memory mirror + write-through: a failed persist never leaves a phantom
 * in-RAM rule the next boot will not know. The producer stamps a rule while a
 * person may be editing it, so every read-change-write runs one at a time.
 */

import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { IScopedLogger, RecordKindHandle, RecordsAccess } from '@dominevo/types'
import { z } from 'zod'
import { ncRecordKinds, type DeviceReportRuleBody } from '../record-kinds.js'
import { storedTags } from '../rule-tags.js'
import {
  type NcDeviceReportRule,
  type NcDeviceReportRuleInput,
  NcDeviceReportRuleInputSchema,
  NcDeviceReportRuleSchema,
} from './device-report-rule.js'

/**
 * @durable class=config owner=pipeline-analytics
 *   write="an operator creates or edits a device-report rule, the producer stamps a delivered window via markGenerated, or the device-removal hook disables the rule of a deleted device"
 *   retention="none — a row goes only when the operator deletes the rule."
 */
export const NC_DEVICE_REPORT_RULES_COLLECTION = 'notification-center:device-report-rules'

export interface NcDeviceReportStoreDeps {
  readonly kind: RecordKindHandle<DeviceReportRuleBody>
  readonly logger: IScopedLogger
  readonly now?: () => number
  readonly newId?: () => string
}

/** A stored row this version cannot read, and whose it is when the row says so. */
export interface UnreadableDeviceReport {
  readonly id: string
  /** `null` = a rule for everyone; absent = the row does not say. */
  readonly ownerUserId?: string | null
}

const OwnerOfRowSchema = z.object({ ownerUserId: z.string().min(1).optional() })

function unreadableRow(id: string, data: unknown): UnreadableDeviceReport {
  const owner = OwnerOfRowSchema.safeParse(data)
  return owner.success ? { id, ownerUserId: owner.data.ownerUserId ?? null } : { id }
}

/** The rule as it will be, or `null` to leave it as it is. */
export type DeviceReportChange = (current: NcDeviceReportRule) => NcDeviceReportRule | null

export class NcDeviceReportStore {
  private readonly byId = new Map<string, NcDeviceReportRule>()
  private readonly kind: RecordKindHandle<DeviceReportRuleBody>
  private readonly logger: IScopedLogger
  private readonly now: () => number
  private readonly newId: () => string
  private broken: readonly UnreadableDeviceReport[] = []
  private loaded = false
  private queue: Promise<unknown> = Promise.resolve()

  constructor(deps: NcDeviceReportStoreDeps) {
    this.logger = deps.logger
    this.now = deps.now ?? ((): number => Date.now())
    this.newId = deps.newId ?? ((): string => randomUUID())
    this.kind = deps.kind
  }

  static of(
    records: Pick<RecordsAccess, 'kind'>,
    logger: IScopedLogger,
    now?: () => number,
    newId?: () => string,
  ): NcDeviceReportStore {
    return new NcDeviceReportStore({
      kind: records.kind(ncRecordKinds['device-report-rules']),
      logger,
      now,
      newId,
    })
  }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }

  load(): Promise<void> {
    return this.locked(async () => {
      try {
        const { records } = await this.kind.query({ limit: 10_000 })
        const next = new Map<string, NcDeviceReportRule>()
        const broken: UnreadableDeviceReport[] = []
        for (const row of records) {
          const parsed = NcDeviceReportRuleSchema.safeParse({ ...row.data, id: row.id })
          if (parsed.success) next.set(row.id, parsed.data)
          else broken.push(unreadableRow(row.id, row.data))
        }
        const hasChanged = !this.loaded || !isDeepStrictEqual(this.byId, next)
        this.byId.clear()
        for (const [id, rule] of next) this.byId.set(id, rule)
        this.broken = broken
        this.loaded = true
        // Read again every few seconds: said once, and then only when a row is not what it was.
        if (hasChanged) {
          this.logger.info('device-report rules loaded', { meta: { rules: next.size } })
        }
        if (broken.length > 0) {
          this.logger.warn('device-report rule rows skipped as malformed', {
            meta: { skipped: broken.length, ruleIds: broken.map((row) => row.id) },
          })
        }
      } catch (err) {
        this.logger.warn('device-report rules load failed — keeping rules already in memory', {
          meta: { error: String(err), rules: this.byId.size },
        })
      }
    })
  }

  /** `false`: the rows were never read here, so an empty list says nothing about them. */
  hasLoaded(): boolean {
    return this.loaded
  }

  /** The rows the last read could not make sense of. */
  unreadable(): readonly UnreadableDeviceReport[] {
    return this.broken
  }

  list(): readonly NcDeviceReportRule[] {
    return [...this.byId.values()].toSorted((a, b) => b.updatedAt - a.updatedAt)
  }

  listEnabled(): readonly NcDeviceReportRule[] {
    return this.list().filter((r) => r.enabled)
  }

  get(ruleId: string): NcDeviceReportRule | null {
    return this.byId.get(ruleId) ?? null
  }

  async create(
    input: NcDeviceReportRuleInput,
    createdBy: string,
    ownerUserId?: string,
  ): Promise<NcDeviceReportRule> {
    const now = this.now()
    const rule = NcDeviceReportRuleSchema.parse({
      ...NcDeviceReportRuleInputSchema.parse(input),
      id: this.newId(),
      ...(ownerUserId !== undefined ? { ownerUserId } : {}),
      createdBy,
      createdAt: now,
      updatedAt: now,
    })
    return this.write(rule)
  }

  /**
   * The rule after `change`, or `null` when there is none. Who the rule is, when it was made and
   * its last delivered window are not `change`'s to set. `updatedAt` grows with every change, and
   * with nothing else: it is what tells an open editor that somebody saved in between.
   */
  change(ruleId: string, change: DeviceReportChange): Promise<NcDeviceReportRule | null> {
    return this.locked(async () => {
      const existing = this.byId.get(ruleId)
      if (existing === undefined) return null
      const next = change(existing)
      if (next === null) return existing
      const { ownerUserId: _owner, generatedAt: _generated, ...edited } = next
      return this.write({
        ...edited,
        id: existing.id,
        ...(existing.ownerUserId !== undefined ? { ownerUserId: existing.ownerUserId } : {}),
        ...(existing.generatedAt !== undefined ? { generatedAt: existing.generatedAt } : {}),
        createdBy: existing.createdBy,
        createdAt: existing.createdAt,
        updatedAt: Math.max(this.now(), existing.updatedAt + 1),
      })
    })
  }

  private async changeKnown(
    ruleId: string,
    change: DeviceReportChange,
  ): Promise<NcDeviceReportRule> {
    const rule = await this.change(ruleId, change)
    if (rule === null) throw new Error(`device-report rule not found: ${ruleId}`)
    return rule
  }

  /** Replace only the tags (the `tags` cap's rename/remove, D1054); `[]` clears them. */
  async setTags(
    ruleId: string,
    tags: readonly string[],
    tagIds?: readonly string[],
  ): Promise<NcDeviceReportRule> {
    return this.changeKnown(ruleId, (rule) => ({
      ...rule,
      tags: [...tags],
      tagIds: tagIds === undefined ? undefined : [...tagIds],
    }))
  }

  async setEnabled(ruleId: string, enabled: boolean): Promise<NcDeviceReportRule> {
    return this.changeKnown(ruleId, (rule) => ({ ...rule, enabled }))
  }

  /** Not an edit: `updatedAt` stays, so an editor open meanwhile can still be saved. */
  markGenerated(ruleId: string, windowEndMs: number): Promise<NcDeviceReportRule> {
    return this.locked(async () => {
      const existing = this.byId.get(ruleId)
      if (!existing) throw new Error(`device-report rule not found: ${ruleId}`)
      return this.write({
        ...existing,
        generatedAt: Math.max(existing.generatedAt ?? 0, windowEndMs),
      })
    })
  }

  /**
   * The device was DELETED (its tombstone drives the removal hook, D865): every
   * enabled rule about it is switched off, never deleted — the operator reads
   * the rule, the reason and its history, and decides. Idempotent; returns the
   * ids it disabled. Logged per rule with the device tag (D391).
   */
  async disableForDevice(deviceId: number): Promise<readonly string[]> {
    const disabled: string[] = []
    for (const rule of this.list()) {
      if (rule.deviceId !== deviceId || !rule.enabled) continue
      await this.setEnabled(rule.id, false)
      disabled.push(rule.id)
      this.logger.warn('device-report rule disabled — its device was deleted', {
        tags: { deviceId },
        meta: { ruleId: rule.id, ruleName: rule.name },
      })
    }
    return disabled
  }

  /**
   * Idempotent delete — unknown ids are a no-op in RAM, still attempted on disk.
   * Throws on a failed durable delete (an operator just pressed a button to remove).
   */
  delete(ruleId: string): Promise<void> {
    return this.locked(async () => {
      this.byId.delete(ruleId)
      try {
        await this.kind.delete(ruleId)
      } catch (err) {
        this.logger.warn('device-report rule durable delete failed', {
          meta: { ruleId, error: err instanceof Error ? err.message : String(err) },
        })
        throw err instanceof Error ? err : new Error(String(err))
      }
    })
  }

  private async write(rule: NcDeviceReportRule): Promise<NcDeviceReportRule> {
    const { tags, tagIds, ...untagged } = rule
    const validated = NcDeviceReportRuleSchema.parse({ ...untagged, ...storedTags(tags, tagIds) })
    const { id, ...body } = validated
    await this.kind.put({ id, data: body })
    this.byId.set(id, validated)
    return validated
  }
}
