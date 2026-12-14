/**
 * The two audit caps local-auth serves: its own rows as an `audit-source`, and
 * the hub's `audit` aggregator over every owner (no new addon: the auth audit
 * is the oldest audit the hub keeps, and this addon already gates on admin).
 */
import {
  type AuditListInput,
  type AuditListResult,
  type AuditSourcePage,
  type AuditSourceQuery,
  type IAuditProvider,
  type IAuditSourceProvider,
  type IScopedLogger,
} from '@dominevo/types'
import type { AuthAuditLog } from '../../auth/auth-audit-log.js'
import { AUTH_AUDIT_SOURCE_ID, listAuthAuditSource } from '../../auth/auth-audit-source.js'
import { type AuditSourceHandle, aggregateAudit } from './audit-aggregator.js'

/** The slice of `ctx.api` the aggregator uses: who the owners are, and the pinned read. */
export interface AuditFanOutApi {
  readonly addons: {
    readonly listCapabilityProviders: {
      query(input: { capName: string }): Promise<readonly { readonly addonId: string }[]>
    }
  }
  readonly auditSource: {
    readonly listAudit: {
      query(input: AuditSourceQuery & { addonId: string }): Promise<AuditSourcePage>
    }
  }
}

export const AUDIT_SOURCE_CAP = 'audit-source'

export function buildAuditSourceProvider(log: () => AuthAuditLog | null): IAuditSourceProvider {
  return {
    listAudit: async (query) => {
      const current = log()
      // The log is not open yet: that is "cannot answer", never "no rows".
      if (current === null) throw new Error(`${AUTH_AUDIT_SOURCE_ID}: the audit log is not open`)
      return listAuthAuditSource(current, query)
    },
  }
}

export function buildAuditProvider(
  api: () => AuditFanOutApi | undefined,
  logger: IScopedLogger,
): IAuditProvider {
  return {
    list: async (input: AuditListInput): Promise<AuditListResult> => {
      const bound = api()
      if (bound === undefined) throw new Error('audit: no api on this context')
      // Failing to enumerate the owners throws: an empty answer would read as "nothing happened".
      const providers = await bound.addons.listCapabilityProviders.query({
        capName: AUDIT_SOURCE_CAP,
      })
      const sources: AuditSourceHandle[] = providers.map((p) => ({
        id: p.addonId,
        listAudit: (query) => bound.auditSource.listAudit.query({ ...query, addonId: p.addonId }),
      }))
      const result = await aggregateAudit(sources, input)
      for (const u of result.unanswered) {
        logger.warn('audit: a source did not answer', {
          meta: { source: u.source, reason: u.reason },
        })
      }
      return result
    },
  }
}
