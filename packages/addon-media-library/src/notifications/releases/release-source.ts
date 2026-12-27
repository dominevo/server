/**
 * The release kinds as `notification-source` offers them. A rule is always one person's, and
 * there is one per kind: there is nothing to create, and no level for everyone.
 */
import { errMsg } from '@dominevo/types'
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
import { notifyText } from '../texts.js'
import {
  isAdminKind,
  RELEASE_KINDS,
  ReleaseConfigSchema,
  type ReleaseKind,
  sendTimeOf,
} from './record-kinds.js'
import { folderLine } from './problems-content.js'
import { kindIdOf, releaseKind, releaseKindOf, releaseSummary } from './release-kinds.js'
import {
  type ReleaseRule,
  type ReleaseRuleEditResult,
  releaseRuleId,
  type ReleaseRuleRef,
  releaseRuleRef,
  type ReleaseRules,
  ReleaseRuleUnreadableError,
  type ReleaseRuleStore,
  type UnreadableReleaseRule,
} from './release-store.js'

const NOT_FOUND: RuleChangeResult = { status: 'not-found' }

const ISSUE_TEXTS: Readonly<Record<Locale, z.core.$ZodErrorMap>> = {
  en: z.locales.en().localeError,
  it: z.locales.it().localeError,
}

export interface ReleaseSourceDeps {
  readonly store: ReleaseRuleStore
  /** The administrators NOW. A throw: could not be read. */
  readonly administrators: () => Promise<ReadonlySet<string>>
  /** Keeps that this person chose on this kind, also once the rule is gone. */
  readonly chosen: (ref: ReleaseRuleRef) => Promise<void>
  /** Drops what else is kept about a person. */
  readonly forget: (userId: string) => Promise<void>
  readonly logger: IScopedLogger
}

/** `null`: they could not be read, and nothing is said about it. */
type Admins = ReadonlySet<string> | null

/** When it is sent; and why it cannot say what it is for, while it cannot. */
function summaryOf({ kind, config, enabled, missingLook }: ReleaseRule, locale: Locale): string {
  const when = releaseSummary(locale, kind, config)
  const block = missingLook?.block ?? null
  if (!enabled || block === null) return when
  return notifyText(locale, 'release.missing.blocked', { when, cause: folderLine(locale, block) })
}

function viewOf(rule: ReleaseRule, locale: Locale, admins: Admins = null): SourceRule {
  const isBarred = admins !== null && isAdminKind(rule.kind) && !admins.has(rule.ownerUserId)
  return {
    id: rule.id,
    kindId: kindIdOf(rule.kind),
    name: notifyText(locale, `release.${rule.kind}.label`),
    enabled: rule.enabled,
    ...(rule.delivery !== undefined ? { delivery: rule.delivery } : {}),
    ownerUserId: rule.ownerUserId,
    config: { ...rule.config },
    rev: rule.rev,
    // None chosen is none, never "all of their devices".
    targets: { kind: 'ids', ids: [...rule.config.targetIds] },
    summary: isBarred ? notifyText(locale, 'release.adminsOnly') : summaryOf(rule, locale),
    ...(rule.lastSentAt !== undefined ? { lastSentAt: rule.lastSentAt } : {}),
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  }
}

function answered({ status, rule }: ReleaseRuleEditResult, locale: Locale): RuleChangeResult {
  return { status, rule: viewOf(rule, locale) }
}

/** The person and the kind a save names, or `null` when they and its id do not go together. */
function refOfSave({ kindId, id, ownerUserId }: SaveSourceRuleInput): ReleaseRuleRef | null {
  const kind = releaseKindOf(kindId)
  if (kind === null || ownerUserId === null) return null
  const ref = { kind, ownerUserId }
  return id === releaseRuleId(ref) ? ref : null
}

export function createReleaseRuleSource(deps: ReleaseSourceDeps): INotificationSourceProvider {
  const { store: kept, administrators, chosen, forget, logger } = deps

  /** A list that cannot be read never hides the rules of anybody. */
  async function admins(): Promise<Admins> {
    try {
      return await administrators()
    } catch (error: unknown) {
      logger.warn('release notifications: who is an administrator cannot be read', {
        meta: { error: errMsg(error) },
      })
      return null
    }
  }

  /** The refusal of a change that only an administrator may make; or `null`. */
  async function barred(
    { kind, ownerUserId }: ReleaseRuleRef,
    locale: Locale,
  ): Promise<RuleChangeResult | null> {
    if (!isAdminKind(kind)) return null
    const known = await admins()
    if (known === null) {
      const message = notifyText(locale, 'release.adminsUnread')
      return { status: 'refused', code: 'admins-unread', message }
    }
    if (known.has(ownerUserId)) return null
    const message = notifyText(locale, 'release.adminsOnly')
    return { status: 'refused', code: 'admins-only', message }
  }

  /**
   * The kinds a person is offered. One for administrators only is also shown to a person who saved
   * its rule while they were one: the rule stays theirs, and says why it sends nothing.
   */
  async function kindsFor(ownerUserId: string): Promise<readonly ReleaseKind[]> {
    if ((await admins())?.has(ownerUserId) === true) return RELEASE_KINDS
    const { rules, unreadable } = await rulesOf(ownerUserId)
    const saved = new Set([...rules.filter(({ rev }) => rev > 0), ...unreadable].map((r) => r.kind))
    return RELEASE_KINDS.filter((kind) => !isAdminKind(kind) || saved.has(kind))
  }

  /** Every rule of a person; a stored one that cannot be read is named, the others are answered. */
  async function rulesOf(ownerUserId: string): Promise<ReleaseRules> {
    const rules: ReleaseRule[] = []
    const unreadable: UnreadableReleaseRule[] = []
    for (const kind of RELEASE_KINDS) {
      const ref = { kind, ownerUserId }
      try {
        rules.push(await kept.of(ref))
      } catch (error: unknown) {
        if (!(error instanceof ReleaseRuleUnreadableError)) throw error
        unreadable.push({ ...ref, id: releaseRuleId(ref) })
      }
    }
    return { rules, unreadable }
  }

  return {
    listKinds: async ({ locale = 'en', ownerUserId }) => {
      const kinds = ownerUserId === undefined ? RELEASE_KINDS : await kindsFor(ownerUserId)
      return kinds.map((kind) => releaseKind(locale, kind))
    },

    listRules: async ({ kindId, ownerUserId, locale = 'en' }) => {
      if (ownerUserId === null) return { rules: [] }
      const read = ownerUserId === undefined ? await kept.list() : await rulesOf(ownerUserId)
      const wanted = ({ kind }: ReleaseRuleRef): boolean =>
        kindId === undefined || kindIdOf(kind) === kindId
      const asked = read.rules.filter(wanted)
      const known = asked.some(({ kind }) => isAdminKind(kind)) ? await admins() : null
      const shown = asked.filter(
        ({ kind, rev, ownerUserId: owner }) =>
          !isAdminKind(kind) || rev > 0 || known?.has(owner) === true,
      )
      const unreadable = read.unreadable.filter(wanted).map((row) => ({
        id: row.id,
        kindId: kindIdOf(row.kind),
        ownerUserId: row.ownerUserId,
      }))
      return {
        rules: shown.map((rule) => viewOf(rule, locale, known)),
        ...(unreadable.length > 0 ? { unreadable } : {}),
      }
    },

    saveRule: async (input) => {
      const { ifRev, enabled, delivery, locale = 'en' } = input
      const ref = refOfSave(input)
      if (ref === null) return NOT_FOUND
      // Off is always taken, for a rule that is there: it can only make it send less.
      const isOff =
        !enabled && isAdminKind(ref.kind) && (await kept.get(releaseRuleId(ref))) !== null
      const refusal = isOff ? null : await barred(ref, locale)
      if (refusal !== null) return refusal
      const parsed = ReleaseConfigSchema.safeParse(input.config, { error: ISSUE_TEXTS[locale] })
      if (!parsed.success) {
        const issues: RuleIssue[] = parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        }))
        return { status: 'invalid', issues }
      }
      const sent = sendTimeOf(ref.kind, parsed.data)
      if (typeof sent === 'string') {
        const message = notifyText(locale, `form.${sent}`)
        return { status: 'invalid', issues: [{ path: 'schedule', message }] }
      }
      const edit = {
        enabled,
        ...(delivery !== undefined ? { delivery } : {}),
        config: parsed.data,
      }
      return answered(await kept.change(ref, ifRev, () => edit), locale)
    },

    setRuleEnabled: async ({ id, enabled, locale = 'en' }) => {
      const ref = releaseRuleRef(id)
      if (ref === null) return NOT_FOUND
      const refusal = enabled ? await barred(ref, locale) : null
      if (refusal !== null) return refusal
      const edited = await kept.change(ref, undefined, ({ config }) => ({ config, enabled }))
      const known = isAdminKind(ref.kind) ? await admins() : null
      return { status: edited.status, rule: viewOf(edited.rule, locale, known) }
    },

    deleteRule: async ({ id }) => {
      const ref = releaseRuleRef(id)
      if (ref === null) return NOT_FOUND
      await chosen(ref)
      return (await kept.remove(id)) ? { status: 'done' } : NOT_FOUND
    },

    testRule: async ({ locale = 'en' }) => ({
      status: 'refused',
      code: 'cannot-test',
      message: notifyText(locale, 'release.cannotTest'),
    }),

    removeUser: async ({ userId }) => {
      // First, so that nothing is given to them any more.
      await forget(userId)
      let had = 0
      for (const kind of RELEASE_KINDS) {
        if (await kept.remove(releaseRuleId({ kind, ownerUserId: userId }))) had += 1
      }
      logger.info('release notifications: the rules of a removed person are gone', {
        meta: { userId, had },
      })
      return { status: 'done' }
    },
  }
}
