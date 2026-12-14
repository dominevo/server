import type { AuditRow, AuditSourceQuery, IScopedLogger } from '@dominevo/types'
import { pageAuditRows } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type AuditFanOutApi, buildAuditProvider } from '../audit-provider.js'

const row = (source: string, id: string, at: number): AuditRow => ({
  id,
  at,
  source,
  action: 'x',
  actorUserId: 'system',
  outcome: 'ok',
})

interface WarnLine {
  readonly message: string
  readonly source: string
}

function warnings(): { readonly logger: IScopedLogger; readonly lines: WarnLine[] } {
  const lines: WarnLine[] = []
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: (message, extras) => {
      lines.push({ message, source: String(extras?.meta?.['source'] ?? '') })
    },
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

/** A `ctx.api` over owners that each hold some rows; `broken` owners throw when asked. */
function fakeApi(
  owners: Readonly<Record<string, readonly AuditRow[]>>,
  broken: readonly string[] = [],
): { readonly api: AuditFanOutApi; readonly asked: string[] } {
  const asked: string[] = []
  const api: AuditFanOutApi = {
    addons: {
      listCapabilityProviders: {
        query: async ({ capName }) => {
          expect(capName).toBe('audit-source')
          return Object.keys(owners).map((addonId) => ({ addonId }))
        },
      },
    },
    auditSource: {
      listAudit: {
        query: async (input: AuditSourceQuery & { addonId: string }) => {
          asked.push(input.addonId)
          if (broken.includes(input.addonId)) throw new Error(`${input.addonId} is down`)
          return pageAuditRows(owners[input.addonId] ?? [], input)
        },
      },
    },
  }
  return { api, asked }
}

describe('buildAuditProvider', () => {
  it('fans out to every audit-source owner and merges their rows newest first', async () => {
    const { api, asked } = fakeApi({
      'local-auth': [row('local-auth', 'a1', 100)],
      'media-library': [row('media-library', 'm1', 200)],
    })
    const { logger } = warnings()
    const result = await buildAuditProvider(() => api, logger).list({ limit: 10 })
    expect(asked.toSorted()).toEqual(['local-auth', 'media-library'])
    expect(result.rows.map((r) => r.id)).toEqual(['m1', 'a1'])
    expect(result.unanswered).toEqual([])
  })

  it('a source that does not answer is named and logged, and the rest still answer', async () => {
    const { api } = fakeApi({ 'local-auth': [row('local-auth', 'a1', 100)], keychain: [] }, [
      'keychain',
    ])
    const { logger, lines } = warnings()
    const result = await buildAuditProvider(() => api, logger).list({ limit: 10 })
    expect(result.rows.map((r) => r.id)).toEqual(['a1'])
    expect(result.unanswered.map((u) => u.source)).toEqual(['keychain'])
    expect(lines).toEqual([{ message: 'audit: a source did not answer', source: 'keychain' }])
  })

  it('failing to enumerate the owners THROWS, never an empty list', async () => {
    const { api } = fakeApi({})
    const failing: AuditFanOutApi = {
      ...api,
      addons: {
        listCapabilityProviders: {
          query: async () => {
            throw new Error('registry unreachable')
          },
        },
      },
    }
    await expect(
      buildAuditProvider(() => failing, warnings().logger).list({ limit: 10 }),
    ).rejects.toThrow('registry unreachable')
  })

  it('a context without an api throws', async () => {
    await expect(
      buildAuditProvider(() => undefined, warnings().logger).list({ limit: 10 }),
    ).rejects.toThrow('no api')
  })
})
