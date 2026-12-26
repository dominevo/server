/**
 * The rules the notification centre offers through `notification-source` (planning#1504, D1244):
 * for now the device reports, one person's and everyone's. They stay in their own store, so a rule
 * keeps its id, its recipients and its last delivered window.
 *
 * The front door (`app-rules`) decides who may ask, sees which devices and targets, and stamps the
 * owner. It does not say WHO is asking, so what only an administrator may change of a person's own
 * report is refused here to everybody.
 */

import { isDeepStrictEqual } from 'node:util'
import type {
  INotificationSourceProvider,
  IScopedLogger,
  Locale,
  RuleChangeResult,
  RuleIssue,
  SaveSourceRuleInput,
  SourceRule,
} from '@dominevo/types'
import { z } from 'zod'
import type { NcReadDeviceBindings } from '../alerts/battery-cap-census.js'
import {
  assertDeviceBindsEnergySystem,
  NcDeviceReportDeviceRefusal,
} from '../device-report/device-report-device-guard.js'
import type {
  NcDeviceReportRule,
  NcDeviceReportRuleInput,
} from '../device-report/device-report-rule.js'
import type { NcDeviceReportStore } from '../device-report/device-report-store.js'
import { changedAdminOnlyField, NC_ADMIN_ONLY_RULE_FIELDS } from '../rule-access.js'
import { deviceReportConfigOf, formFieldOf, parseDeviceReport } from './device-report-config.js'
import {
  DEVICE_REPORT_EVERYONE_KIND_ID,
  DEVICE_REPORT_KIND_ID,
  deviceReportKinds,
  deviceReportSummary,
} from './device-report-kinds.js'
import { ruleText } from './texts.js'

const NOT_FOUND: RuleChangeResult = { status: 'not-found' }
/** `createdBy` of a rule made through the front door, which does not say who asked. */
const CREATED_THROUGH_DOOR = 'app-rules'

export interface NcRuleSourceDeps {
  readonly deviceReports: NcDeviceReportStore
  /** One device's bindings: the save-time `energy-system` check. */
  readonly readDeviceBindings: NcReadDeviceBindings
  readonly deviceName: (deviceId: number) => string | undefined
  readonly logger: IScopedLogger
}

/** What is wrong with a setting, in the person's language. */
const ISSUE_TEXTS: Readonly<Record<Locale, z.core.$ZodErrorMap>> = {
  en: z.locales.en().localeError,
  it: z.locales.it().localeError,
}

function kindIdOf(rule: NcDeviceReportRule): string {
  return rule.ownerUserId === undefined ? DEVICE_REPORT_EVERYONE_KIND_ID : DEVICE_REPORT_KIND_ID
}

/** What a person must fill in, said in words instead of as a type error. */
const REQUIRED_FIELDS: ReadonlySet<string> = new Set(['name', 'deviceId', 'targetIds', 'schedule'])

function isMissing(field: string, input: SaveSourceRuleInput): boolean {
  const value = field === 'name' ? input.name.trim() : input.config[field]
  return (
    REQUIRED_FIELDS.has(field) &&
    (value === undefined || value === '' || (Array.isArray(value) && value.length === 0))
  )
}

function issuesOf(error: z.ZodError, input: SaveSourceRuleInput, locale: Locale): RuleIssue[] {
  const byField = new Map<string, string>()
  for (const issue of error.issues) {
    const field = formFieldOf(issue.path)
    if (byField.has(field)) continue
    byField.set(
      field,
      isMissing(field, input) ? ruleText(locale, `deviceReport.required.${field}`) : issue.message,
    )
  }
  return [...byField].map(([path, message]) => ({ path, message }))
}

/**
 * Whether `next` changes what only an administrator sets on somebody's report: the device, whose
 * history the hub reads as itself, and the admin-only fields of every rule. A setting that is left
 * out was cleared, which is a change too.
 */
function changesWhatIsTheAdmins(next: NcDeviceReportRuleInput, stored: NcDeviceReportRule) {
  const whole = Object.fromEntries(
    NC_ADMIN_ONLY_RULE_FIELDS.map((field) => [field, next[field] ?? []]),
  )
  return (
    next.deviceId !== stored.deviceId ||
    changedAdminOnlyField(whole, stored) !== undefined ||
    !isDeepStrictEqual(next.tagIds ?? [], stored.tagIds ?? [])
  )
}

export function createNcRuleSource(deps: NcRuleSourceDeps): INotificationSourceProvider {
  const { deviceReports: store, logger } = deps

  /** An empty list means "no rule", so rows that were never read are an error, not an empty list. */
  function assertRead(): void {
    if (!store.hasLoaded()) throw new Error('the device reports have not been read yet')
  }

  function viewOf(rule: NcDeviceReportRule, locale: Locale): SourceRule {
    return {
      id: rule.id,
      kindId: kindIdOf(rule),
      name: rule.name,
      enabled: rule.enabled,
      ...(rule.delivery !== undefined ? { delivery: rule.delivery } : {}),
      ownerUserId: rule.ownerUserId ?? null,
      config: deviceReportConfigOf(rule),
      // Moves with every edit and not with a delivered window, unlike the revision of the row.
      rev: rule.updatedAt,
      targets: { kind: 'ids', ids: rule.targets.map((target) => target.targetId) },
      summary: deviceReportSummary(locale, rule, deps.deviceName(rule.deviceId)),
      ...(rule.generatedAt !== undefined ? { lastSentAt: rule.generatedAt } : {}),
      createdAt: rule.createdAt,
      updatedAt: rule.updatedAt,
    }
  }

  function told(event: string, rule: NcDeviceReportRule): void {
    logger.info(`device-report rule ${event}`, {
      tags: { deviceId: rule.deviceId },
      meta: { ruleId: rule.id, owner: rule.ownerUserId ?? null },
    })
  }

  function refusedToEverybody(code: 'cannot-create' | 'admin-only', locale: Locale) {
    const message = ruleText(locale, `deviceReport.refused.${code}`)
    return { status: 'refused', code, message } as const
  }

  /** What is wrong with the device, or `null` when it can be reported on. */
  async function deviceIssue(deviceId: number, locale: Locale): Promise<RuleChangeResult | null> {
    try {
      await assertDeviceBindsEnergySystem(deps.readDeviceBindings, deviceId)
      return null
    } catch (error) {
      if (!(error instanceof NcDeviceReportDeviceRefusal)) throw error
      logger.warn('device-report rule not saved', {
        tags: { deviceId },
        meta: { error: error.message },
      })
      const message = ruleText(locale, `deviceReport.device.${error.reason}`)
      return { status: 'invalid', issues: [{ path: 'deviceId', message }] }
    }
  }

  async function create(
    input: NcDeviceReportRuleInput,
    kindId: string,
    locale: Locale,
  ): Promise<RuleChangeResult> {
    if (kindId !== DEVICE_REPORT_EVERYONE_KIND_ID) {
      return refusedToEverybody('cannot-create', locale)
    }
    const wrong = await deviceIssue(input.deviceId, locale)
    if (wrong !== null) return wrong
    const rule = await store.create(input, CREATED_THROUGH_DOOR)
    told('created', rule)
    return { status: 'saved', rule: viewOf(rule, locale) }
  }

  async function edit(
    stored: NcDeviceReportRule,
    input: NcDeviceReportRuleInput,
    ifRev: number,
    locale: Locale,
  ): Promise<RuleChangeResult> {
    if (stored.ownerUserId !== undefined && changesWhatIsTheAdmins(input, stored)) {
      return refusedToEverybody('admin-only', locale)
    }
    if (input.deviceId !== stored.deviceId) {
      const wrong = await deviceIssue(input.deviceId, locale)
      if (wrong !== null) return wrong
    }
    let conflict = false
    const rule = await store.change(stored.id, (current) => {
      conflict = current.updatedAt !== ifRev
      if (conflict) return null
      const { id, createdBy, createdAt, updatedAt } = current
      // A save that does not say how it is delivered keeps what is stored.
      const delivery = input.delivery ?? current.delivery
      return {
        ...input,
        ...(delivery !== undefined ? { delivery } : {}),
        id,
        createdBy,
        createdAt,
        updatedAt,
      }
    })
    if (rule === null) return NOT_FOUND
    if (!conflict) told('updated', rule)
    return { status: conflict ? 'conflict' : 'saved', rule: viewOf(rule, locale) }
  }

  return {
    listKinds: async ({ locale = 'en' }) => deviceReportKinds(locale),

    listRules: async ({ kindId, ownerUserId, locale = 'en' }) => {
      assertRead()
      const isAsked = (row: { readonly ownerUserId?: string | null }): boolean =>
        ownerUserId === undefined || (row.ownerUserId ?? null) === ownerUserId
      const rules = store
        .list()
        .filter((rule) => isAsked(rule) && (kindId === undefined || kindIdOf(rule) === kindId))
      // A row that does not say whose it is, is told only to who asks for everything.
      const unreadable = store
        .unreadable()
        .filter((row) => ownerUserId === undefined || row.ownerUserId === ownerUserId)
      return {
        rules: rules.map((rule) => viewOf(rule, locale)),
        ...(unreadable.length > 0 ? { unreadable: unreadable.map((row) => ({ ...row })) } : {}),
      }
    },

    saveRule: async (input) => {
      assertRead()
      const { kindId, id, ownerUserId, locale = 'en' } = input
      const expected = ownerUserId === null ? DEVICE_REPORT_EVERYONE_KIND_ID : DEVICE_REPORT_KIND_ID
      if (kindId !== expected) return NOT_FOUND
      const stored = id === undefined ? undefined : store.get(id)
      if (stored === null) return NOT_FOUND
      if (stored !== undefined && (stored.ownerUserId ?? null) !== ownerUserId) return NOT_FOUND
      const parsed = parseDeviceReport(input, ISSUE_TEXTS[locale])
      if (!parsed.success) {
        return { status: 'invalid', issues: issuesOf(parsed.error, input, locale) }
      }
      return stored === undefined
        ? create(parsed.data, kindId, locale)
        : edit(stored, parsed.data, input.ifRev ?? stored.updatedAt, locale)
    },

    setRuleEnabled: async ({ id, enabled, locale = 'en' }) => {
      assertRead()
      const rule = await store.change(id, (current) =>
        current.enabled === enabled ? null : { ...current, enabled },
      )
      if (rule === null) return NOT_FOUND
      told(enabled ? 'switched on' : 'switched off', rule)
      return { status: 'saved', rule: viewOf(rule, locale) }
    },

    deleteRule: async ({ id }) => {
      assertRead()
      const rule = store.get(id)
      if (rule === null) return NOT_FOUND
      await store.delete(id)
      told('deleted', rule)
      return { status: 'done' }
    },

    testRule: async ({ locale = 'en' }) => ({
      status: 'refused',
      code: 'cannot-test',
      message: ruleText(locale, 'cannotTest'),
    }),

    removeUser: async ({ userId }) => {
      assertRead()
      const kept = store.unreadable().filter((row) => row.ownerUserId === userId)
      if (kept.length > 0) {
        logger.warn('a deleted person keeps a device report that cannot be read', {
          meta: { userId, ruleIds: kept.map((row) => row.id) },
        })
      }
      for (const rule of store.list()) {
        if (rule.ownerUserId !== userId) continue
        await store.delete(rule.id)
        told('deleted with its owner', rule)
      }
      return { status: 'done' }
    },
  }
}
