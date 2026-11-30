/**
 * The per-user passkey alert carried by `auth.me`: a signed-in user who did
 * NOT sign in with a passkey, and who owns passkeys bound to a relying-party
 * id the hub no longer uses, is told which ones - their browser will not offer
 * them here, so without this the passkey simply never appears.
 *
 * A passkey sign-in proves the passkeys of THIS domain work, but the user's
 * other, stale ones stay stale: the alert is only suppressed for the session
 * that already used one, where the user has just seen a passkey work.
 */
import type { CapabilityRegistry } from '@dominevo/server/system'
import { z } from 'zod'
import type { MoleculerService } from '../core/moleculer/moleculer.service.js'
import { userManagementInternal } from './hub-sessions.js'
import { resolvePasskeyProvider } from './passkey-provider.js'

export const OrphanedPasskeySchema = z.object({
  credentialId: z.string(),
  label: z.string(),
  /** The domain the passkey is bound to (not a secret). */
  rpId: z.string(),
})

export type OrphanedPasskey = z.infer<typeof OrphanedPasskeySchema>

export interface OrphanedPasskeysLogger {
  warn(message: string, options?: { readonly tags?: { readonly userId?: string } }): void
}

export interface OrphanedPasskeysQuery {
  readonly registry: CapabilityRegistry | null
  readonly moleculer: MoleculerService | null
  readonly userId: string
  readonly sessionId: string | undefined
  readonly logger?: OrphanedPasskeysLogger | null
}

/** Never throws: a lookup that fails reads as "nothing to report", with a warn. */
export async function orphanedPasskeysOf(query: OrphanedPasskeysQuery): Promise<OrphanedPasskey[]> {
  const { registry, moleculer, userId, sessionId, logger } = query
  if (registry === null || sessionId === undefined) return []
  try {
    const check = userManagementInternal(registry)?.sessions.check(sessionId)
    if (check?.state !== 'active' || check.session.method === 'passkey') return []
    const provider = resolvePasskeyProvider(registry, moleculer)
    if (provider === null) return []
    const orphaned: OrphanedPasskey[] = []
    for (const pk of await provider.listPasskeys({ userId })) {
      if (pk.status === 'orphaned' && pk.rpId !== null) {
        orphaned.push({ credentialId: pk.credentialId, label: pk.label, rpId: pk.rpId })
      }
    }
    return orphaned
  } catch (error) {
    logger?.warn(
      `Orphaned-passkey check failed, nothing reported: ${error instanceof Error ? error.message : String(error)}`,
      { tags: { userId } },
    )
    return []
  }
}
