/**
 * Durable device-report rule set — the calendar-events store's twin over the
 * `notification-center/device-report-rules` record kind. Owner stamp:
 * `pipeline-analytics` (the hosting addon).
 *
 * In-memory mirror + write-through: a failed persist never leaves a phantom
 * in-RAM rule the next boot will not know.
 */

import { randomUUID } from 'node:crypto'
import type { IScopedLogger, RecordKindHandle, RecordsAccess } from '@dominevo/types'
import { ncRecordKinds, type DeviceReportRuleBody } from '../record-kinds.js'
import { staleIdsDropped, storedTags } from '../rule-tags.js'
import {
  type NcDeviceReportRule,
  type NcDeviceReportRuleInput,
  NcDeviceReportRuleInputSchema,
  type NcDeviceReportRulePatch,
  NcDeviceReportRuleSchema,
  type NcDeviceReportTemplate,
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

function applyTemplatePatch(
  merged: NcDeviceReportRule,
  template: NcDeviceReportTemplate | null | undefined,
): NcDeviceReportRule {
  if (template === undefined) return merged
  if (template !== null) return { ...merged, template }
  const { template: _cleared, ...rest } = merged
  return rest
}

export class NcDeviceReportStore {
  private readonly byId = new Map<string, NcDeviceReportRule>()
  private readonly kind: RecordKindHandle<DeviceReportRuleBody>
  private readonly logger: IScopedLogger
  private readonly now: () => number
  private readonly newId: () => string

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

  async load(): Promise<void> {
    try {
      const { records } = await this.kind.query({ limit: 10_000 })
      const next = new Map<string, NcDeviceReportRule>()
      let skipped = 0
      for (const row of records) {
        const parsed = NcDeviceReportRuleSchema.safeParse({ ...row.data, id: row.id })
        if (!parsed.success) {
          skipped += 1
          continue
        }
        next.set(row.id, parsed.data)
      }
      this.byId.clear()
      for (const [id, rule] of next) this.byId.set(id, rule)
      if (skipped > 0) {
        this.logger.warn('device-report rule rows skipped as malformed', { meta: { skipped } })
      }
    } catch (err) {
      this.logger.warn('device-report rules load failed — keeping rules already in memory', {
        meta: { error: String(err), rules: this.byId.size },
      })
    }
    this.logger.debug('device-report rules loaded', { meta: { rules: this.byId.size } })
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

  listForOwner(userId: string): readonly NcDeviceReportRule[] {
    return this.list().filter((r) => r.ownerUserId === undefined || r.ownerUserId === userId)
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

  async update(ruleId: string, patch: NcDeviceReportRulePatch): Promise<NcDeviceReportRule> {
    const existing = this.byId.get(ruleId)
    if (!existing) throw new Error(`device-report rule not found: ${ruleId}`)
    const { template, ...rest } = patch
    const merged: NcDeviceReportRule = {
      ...existing,
      ...rest,
      ...staleIdsDropped(patch),
      id: existing.id,
      ...(existing.ownerUserId !== undefined ? { ownerUserId: existing.ownerUserId } : {}),
      ...(existing.generatedAt !== undefined ? { generatedAt: existing.generatedAt } : {}),
      createdBy: existing.createdBy,
      createdAt: existing.createdAt,
      updatedAt: this.now(),
    }
    return this.write(applyTemplatePatch(merged, template))
  }

  /** Replace only the tags (the `tags` cap's rename/remove, D1054); `[]` clears them. */
  async setTags(
    ruleId: string,
    tags: readonly string[],
    tagIds?: readonly string[],
  ): Promise<NcDeviceReportRule> {
    return this.update(ruleId, {
      tags: [...tags],
      ...(tagIds === undefined ? {} : { tagIds: [...tagIds] }),
    })
  }

  async setEnabled(ruleId: string, enabled: boolean): Promise<NcDeviceReportRule> {
    return this.update(ruleId, { enabled })
  }

  async markGenerated(ruleId: string, windowEndMs: number): Promise<NcDeviceReportRule> {
    const existing = this.byId.get(ruleId)
    if (!existing) throw new Error(`device-report rule not found: ${ruleId}`)
    return this.write({
      ...existing,
      generatedAt: Math.max(existing.generatedAt ?? 0, windowEndMs),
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
  async delete(ruleId: string): Promise<void> {
    this.byId.delete(ruleId)
    try {
      await this.kind.delete(ruleId)
    } catch (err) {
      this.logger.warn('device-report rule durable delete failed', {
        meta: { ruleId, error: err instanceof Error ? err.message : String(err) },
      })
      throw err instanceof Error ? err : new Error(String(err))
    }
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
