/**
 * The release kinds as `notification-source` offers them. A rule is always one person's, and
 * there is one per kind: there is nothing to create, and no level for everyone.
 */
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
import { RELEASE_KINDS, ReleaseConfigSchema, sendTimeOf } from './record-kinds.js'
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
  /** Drops what else is kept about a person. */
  readonly forget: (userId: string) => Promise<void>
  readonly logger: IScopedLogger
}

function viewOf(rule: ReleaseRule, locale: Locale): SourceRule {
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
    summary: releaseSummary(locale, rule.kind, rule.config),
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
  const { store: kept, forget, logger } = deps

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
    listKinds: async ({ locale = 'en' }) => RELEASE_KINDS.map((kind) => releaseKind(locale, kind)),

    listRules: async ({ kindId, ownerUserId, locale = 'en' }) => {
      if (ownerUserId === null) return { rules: [] }
      const read = ownerUserId === undefined ? await kept.list() : await rulesOf(ownerUserId)
      const wanted = ({ kind }: ReleaseRuleRef): boolean =>
        kindId === undefined || kindIdOf(kind) === kindId
      const unreadable = read.unreadable.filter(wanted).map((row) => ({
        id: row.id,
        kindId: kindIdOf(row.kind),
        ownerUserId: row.ownerUserId,
      }))
      return {
        rules: read.rules.filter(wanted).map((rule) => viewOf(rule, locale)),
        ...(unreadable.length > 0 ? { unreadable } : {}),
      }
    },

    saveRule: async (input) => {
      const { ifRev, enabled, delivery, locale = 'en' } = input
      const ref = refOfSave(input)
      if (ref === null) return NOT_FOUND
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
      const edited = await kept.change(ref, undefined, ({ config }) => ({ config, enabled }))
      return answered(edited, locale)
    },

    deleteRule: async ({ id }) =>
      releaseRuleRef(id) !== null && (await kept.remove(id)) ? { status: 'done' } : NOT_FOUND,

    testRule: async ({ locale = 'en' }) => ({
      status: 'refused',
      code: 'cannot-test',
      message: notifyText(locale, 'release.cannotTest'),
    }),

    removeUser: async ({ userId }) => {
      let had = 0
      for (const kind of RELEASE_KINDS) {
        if (await kept.remove(releaseRuleId({ kind, ownerUserId: userId }))) had += 1
      }
      await forget(userId)
      logger.info('release notifications: the rules of a removed person are gone', {
        meta: { userId, had },
      })
      return { status: 'done' }
    },
  }
}
