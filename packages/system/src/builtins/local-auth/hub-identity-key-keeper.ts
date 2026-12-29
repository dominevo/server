/**
 * Keeps the process's hub identity in step with the keychain (D1313), as `JwtSigningKeyKeeper` does
 * for the session signing key: it loads the key at start, loads it again when it changes (a keychain
 * reset), and asks again while the keychain does not answer. Until then the hub proves nothing, and
 * no key is made in its place. A key that works stays while a later read fails.
 */
import type { SecretsAccess } from '@dominevo/types'
import {
  getProcessHubIdentityState,
  HUB_IDENTITY_KEY_REF,
  type HubIdentityState,
  type LoadHubIdentityDeps,
  loadHubIdentity,
  setProcessHubIdentity,
} from '../../auth/hub-identity-key.js'

/** How often a keychain that does not answer is asked again. */
export const HUB_IDENTITY_RETRY_MS = 30_000

export interface HubIdentityKeyKeeperDeps extends Omit<LoadHubIdentityDeps, 'secrets'> {
  /** A keychain handle for owner `system`; `null` when this process has no keychain door. */
  readonly secrets: SecretsAccess | null
  readonly retryMs?: number
}

export class HubIdentityKeyKeeper {
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private unsubscribe: (() => void) | null = null
  private stopped = false
  /** The reason that was logged last. */
  private reported: string | null = null
  /** One load at a time: two that both find no key would make two. */
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly deps: HubIdentityKeyKeeperDeps) {}

  async start(): Promise<void> {
    const secrets = this.deps.secrets
    if (secrets === null) {
      this.apply({ state: 'unavailable', reason: 'no keychain door in this process' })
      return
    }
    this.unsubscribe = secrets.onChange((ref) => {
      if (ref === HUB_IDENTITY_KEY_REF) void this.load(secrets)
    })
    await this.load(secrets)
  }

  stop(): void {
    this.stopped = true
    if (this.retryTimer !== null) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.unsubscribe?.()
    this.unsubscribe = null
  }

  private load(secrets: SecretsAccess): Promise<void> {
    this.queue = this.queue.then(() => this.loadNow(secrets))
    return this.queue
  }

  private async loadNow(secrets: SecretsAccess): Promise<void> {
    if (this.stopped) return
    const next = await loadHubIdentity({ ...this.deps, secrets })
    if (this.stopped) return
    this.apply(next)
    if (next.state === 'unavailable') this.scheduleRetry(secrets)
  }

  private apply(next: HubIdentityState): void {
    const previous = getProcessHubIdentityState()
    if (next.state === 'ready') {
      if (previous.state !== 'ready' || previous.identity.keyId !== next.identity.keyId) {
        this.deps.logger.info('Hub identity key loaded from the keychain', {
          meta: { keyId: next.identity.keyId },
        })
      }
      setProcessHubIdentity(next)
      return
    }
    if (previous.state === 'ready') return
    setProcessHubIdentity(next)
    // Once per reason: a locked keychain is asked every 30 s.
    if (this.reported === next.reason) return
    this.reported = next.reason
    this.deps.logger.error(
      'The hub cannot prove its identity: the key cannot be read from the keychain. ' +
        'Apps that know this hub do not connect until the keychain unlocks. No other key is used.',
      { meta: { reason: next.reason, ref: HUB_IDENTITY_KEY_REF } },
    )
  }

  private scheduleRetry(secrets: SecretsAccess): void {
    if (this.stopped || this.retryTimer !== null) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.load(secrets)
    }, this.deps.retryMs ?? HUB_IDENTITY_RETRY_MS)
    this.retryTimer.unref?.()
  }
}
