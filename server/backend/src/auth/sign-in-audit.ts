/**
 * The audit rows of what leads to a session without being one (planning#1625): a hand-off code
 * minted, a hand-off code redeemed, a passkey enrolled. Ids and the client only: never the code,
 * its verifier or its state.
 *
 * A row that cannot be written is logged and blocks nothing, like every other auth audit row.
 */
import type { AuthAuditEvent } from '@dominevo/server/system'
import type { IScopedLogger } from '@dominevo/types'
import type { AuthNetworkPolicy } from './auth-network-policy.js'
import { type UserManagementSource, userManagementInternal } from './hub-sessions.js'

const CLIENT_LABEL_MAX = 200

/** Where a sign-in step came from: the real client address and its User-Agent. */
export interface SignInOrigin {
  readonly ip?: string
  readonly client?: string
}

/** The short client label (User-Agent) of a request, when it sent one. */
export function clientLabelOf(
  headers: Readonly<Record<string, string | readonly string[] | undefined>> | undefined,
): string | undefined {
  const raw = headers?.['user-agent']
  const value = typeof raw === 'string' ? raw : raw?.[0]
  return value !== undefined && value.length > 0 ? value.slice(0, CLIENT_LABEL_MAX) : undefined
}

export function signInOriginOf(
  request: unknown,
  headers: Parameters<typeof clientLabelOf>[0],
  network: Pick<AuthNetworkPolicy, 'clientAddress'>,
): SignInOrigin {
  const ip = network.clientAddress(request).ip
  const client = clientLabelOf(headers)
  return {
    ...(ip !== null ? { ip } : {}),
    ...(client !== undefined ? { client } : {}),
  }
}

export type SignInAuditAction = Extract<
  AuthAuditEvent['action'],
  'handoff-code-minted' | 'handoff-code-redeemed' | 'passkey-enrolled'
>

export interface SignInAuditEvent {
  readonly action: SignInAuditAction
  readonly userId: string
  readonly origin: SignInOrigin
  /** The login session or the passkey the event is about. */
  readonly credentialId?: string
  readonly detail?: Readonly<Record<string, string>>
}

export type SignInAuditSink = (event: SignInAuditEvent) => Promise<void>

/** Writes through the hub-internal surface of `registry`'s user-management. Never throws. */
export function createSignInAudit(
  registry: UserManagementSource | null,
  logger: Pick<IScopedLogger, 'warn'> | undefined,
): SignInAuditSink {
  return async ({ action, userId, origin, credentialId, detail }) => {
    const notWritten = (reason: string): void => {
      logger?.warn('Sign-in audit row not written', {
        tags: { userId },
        meta: { action, reason },
      })
    }
    const internal = registry === null ? null : userManagementInternal(registry)
    if (internal === null) return notWritten('user-management is not available')
    try {
      await internal.audit.record({
        action,
        userId,
        ...(origin.ip !== undefined ? { ip: origin.ip } : {}),
        ...(credentialId !== undefined ? { credentialId } : {}),
        detail: {
          ...detail,
          ...(origin.client !== undefined ? { client: origin.client } : {}),
        },
      })
    } catch (error: unknown) {
      notWritten(error instanceof Error ? error.message : String(error))
    }
  }
}
