/**
 * Human wording for the auth audit trail (`auth.listAuthAudit`). The actions
 * are the hub's `AUTH_AUDIT_ACTIONS`; an action this UI does not know yet is
 * shown by its name with its raw detail fields, never dropped.
 */
import { describeMethod, formatDateTime } from './session-client'
import i18n from '../../i18n/index'

export interface AuthAuditRecord {
  readonly id: string
  readonly at: number
  readonly action: string
  readonly userId?: string
  readonly ip?: string
  readonly credentialId?: string
  readonly detail?: Readonly<Record<string, string | number | boolean>>
}

export interface AuditWording {
  readonly title: string
  readonly details: readonly string[]
}

type Detail = NonNullable<AuthAuditRecord['detail']>

/** `auth.revokeCredentials` kinds, plural, for the bulk audit title. */
const BULK_NOUN_KEY: Readonly<Record<string, string>> = {
  'by-id': 'helpers.authAuditWording.bulkNoun.credential',
  'share-link': 'helpers.authAuditWording.bulkNoun.shareLink',
  'admin-token': 'helpers.authAuditWording.bulkNoun.adminToken',
  'login-session': 'helpers.authAuditWording.bulkNoun.loginSession',
}

function str(detail: Detail, key: string): string | null {
  const v = detail[key]
  return typeof v === 'string' && v.length > 0 ? v : null
}

function tokenName(detail: Detail, tokenNameById: ReadonlyMap<string, string>): string {
  const id = str(detail, 'tokenId')
  return str(detail, 'name') ?? (id !== null ? tokenNameById.get(id) : undefined) ?? id ?? '?'
}

function present(values: readonly (string | null)[]): string[] {
  return values.filter((v): v is string => v !== null)
}

function prefixLine(detail: Detail): string | null {
  const prefix = str(detail, 'prefix')
  return prefix === null ? null : i18n.t('helpers.authAuditWording.prefix', { prefix })
}

/** What a hand-off code is for (`HandoffPurpose` on the hub). */
const HANDOFF_PURPOSE_KEY: Readonly<Record<string, string>> = {
  'new-session': 'helpers.authAuditWording.handoffPurpose.newSession',
  renew: 'helpers.authAuditWording.handoffPurpose.renew',
  'step-up': 'helpers.authAuditWording.handoffPurpose.stepUp',
}

function clientLine(detail: Detail): string | null {
  const client = str(detail, 'client')
  return client === null ? null : i18n.t('helpers.authAuditWording.client', { client })
}

function signedInWithLine(detail: Detail): string | null {
  const method = str(detail, 'method')
  return method === null
    ? null
    : i18n.t('helpers.authAuditWording.signedInWith', { method: describeMethod(method) })
}

function handoffDetails(detail: Detail): string[] {
  const purpose = str(detail, 'purpose')
  const purposeKey = purpose === null ? undefined : HANDOFF_PURPOSE_KEY[purpose]
  const opened = str(detail, 'openedSessionId')
  return present([
    purposeKey === undefined ? purpose : i18n.t(purposeKey),
    signedInWithLine(detail),
    opened === null ? null : i18n.t('helpers.authAuditWording.openedSession', { id: opened }),
    clientLine(detail),
  ])
}

export function describeAuditEvent(
  record: AuthAuditRecord,
  tokenNameById: ReadonlyMap<string, string>,
): AuditWording {
  const detail: Detail = record.detail ?? {}
  switch (record.action) {
    case 'admin-token-created': {
      const expiresAt = detail['expiresAt']
      return {
        title: i18n.t('helpers.authAuditWording.tokenCreated', {
          name: tokenName(detail, tokenNameById),
        }),
        details: present([
          prefixLine(detail),
          typeof expiresAt === 'number'
            ? i18n.t('helpers.authAuditWording.expires', { at: formatDateTime(expiresAt) })
            : null,
        ]),
      }
    }
    case 'admin-token-used': {
      const path = str(detail, 'path')
      return {
        title: i18n.t('helpers.authAuditWording.tokenUsed', {
          name: tokenName(detail, tokenNameById),
        }),
        details: present([
          prefixLine(detail),
          path === null ? null : i18n.t('helpers.authAuditWording.call', { path }),
        ]),
      }
    }
    case 'credential-used': {
      const requests = detail['requests']
      const id = record.credentialId ?? str(detail, 'credentialId')
      const name = id === null || id === undefined ? undefined : tokenNameById.get(id)
      return {
        title:
          name === undefined
            ? i18n.t('helpers.authAuditWording.credentialUsedAnon')
            : i18n.t('helpers.authAuditWording.credentialUsed', { name }),
        details: present([
          clientLine(detail),
          typeof requests === 'number' && requests > 0
            ? i18n.t('helpers.authAuditWording.requests', { count: requests })
            : null,
        ]),
      }
    }
    case 'token-minted': {
      const expiresAt = detail['expiresAt']
      return {
        title: i18n.t('helpers.authAuditWording.tokenMinted', {
          name: tokenName(detail, tokenNameById),
        }),
        details: present([
          typeof expiresAt === 'number'
            ? i18n.t('helpers.authAuditWording.expires', { at: formatDateTime(expiresAt) })
            : null,
        ]),
      }
    }
    case 'token-revoked':
      return {
        title: i18n.t('helpers.authAuditWording.anyTokenRevoked', {
          name: tokenName(detail, tokenNameById),
        }),
        details: [],
      }
    case 'admin-token-revoked':
      return {
        title: i18n.t('helpers.authAuditWording.tokenRevoked', {
          name: tokenName(detail, tokenNameById),
        }),
        details: present([prefixLine(detail)]),
      }
    case 'credentials-revoked': {
      const kind = str(detail, 'kind') ?? 'credential'
      const revoked = detail['revoked']
      const skipped = detail['skipped']
      const nounKey = BULK_NOUN_KEY[kind]
      const noun = nounKey === undefined ? `${kind}s` : i18n.t(nounKey)
      return {
        title: i18n.t('helpers.authAuditWording.bulkRevoked', {
          n: typeof revoked === 'number' ? String(revoked) : '?',
          noun,
        }),
        details: present([
          typeof skipped === 'number' && skipped > 0
            ? i18n.t('helpers.authAuditWording.skipped', { count: skipped })
            : null,
          str(detail, 'ids') === null
            ? null
            : i18n.t('helpers.authAuditWording.ids', { ids: str(detail, 'ids') ?? '' }),
        ]),
      }
    }
    case 'second-factor-skipped': {
      const factors = str(detail, 'factors')
      return {
        title: i18n.t('helpers.authAuditWording.secondFactorSkipped'),
        details: present([
          signedInWithLine(detail),
          factors === null
            ? null
            : i18n.t('helpers.authAuditWording.skippedFactors', {
                factors: factors.split(',').join(', '),
              }),
        ]),
      }
    }
    case 'handoff-code-minted':
      return {
        title: i18n.t('helpers.authAuditWording.handoffMinted'),
        details: handoffDetails(detail),
      }
    case 'handoff-code-redeemed':
      return {
        title: i18n.t('helpers.authAuditWording.handoffRedeemed'),
        details: handoffDetails(detail),
      }
    case 'passkey-enrolled': {
      const by = str(detail, 'by')
      return {
        title: i18n.t('helpers.authAuditWording.passkeyEnrolled'),
        details: present([
          by === null ? null : i18n.t('helpers.authAuditWording.enrolledBy', { by }),
          clientLine(detail),
        ]),
      }
    }
    default:
      return {
        title: record.action,
        details: Object.entries(detail).map(([k, v]) => `${k}: ${String(v)}`),
      }
  }
}
