/**
 * The engines that start with the hub: those of the profiles that ask for it. One whose model is not
 * on its node is left alone, because nobody saved or used it: it may have been removed.
 *
 * A node that starts after the hub, or is updated after it, does not answer the first time. Its
 * profiles are kept aside and started when it says its engine is there.
 */
import type { IScopedLogger, LlmProfile } from '@dominevo/types'
import { managedRuntimeOf } from '../kinds/provider-config.js'
import type { ProfileStore } from '../profile-store.js'
import type { RuntimeClient } from '../provider.js'

export interface AutoStartDeps {
  readonly store: Pick<ProfileStore, 'list' | 'getById'>
  readonly runtime: Pick<RuntimeClient, 'modelState' | 'ensureStarted'>
  readonly logger: IScopedLogger
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export class AutoStart {
  /** Profile id → the node that did not answer for it. */
  private readonly waiting = new Map<string, string>()

  constructor(private readonly deps: AutoStartDeps) {}

  async start(): Promise<void> {
    for (const profile of await this.deps.store.list()) await this.startOne(profile)
  }

  /** The node says its engine is there. It says so again and again; only who is waiting is started. */
  async nodeReady(nodeId: string): Promise<void> {
    const profileIds = [...this.waiting].flatMap(([id, node]) => (node === nodeId ? [id] : []))
    for (const id of profileIds) this.waiting.delete(id)
    for (const id of profileIds) {
      const profile = await this.deps.store.getById(id)
      if (profile !== null) await this.startOne(profile)
    }
  }

  private async startOne(profile: LlmProfile): Promise<void> {
    const managed = profile.enabled ? managedRuntimeOf(profile) : null
    if (managed === null || !managed.autoStart) return
    const { runtime, logger } = this.deps
    const { nodeId } = managed
    const meta = { profileId: profile.id, nodeId }
    const state = await runtime
      .modelState(nodeId, managed.model)
      .then((now) => now.state)
      .catch((err: unknown) => {
        this.waiting.set(profile.id, nodeId)
        logger.warn('engine not started with the hub: it starts when its node answers', {
          meta: { ...meta, error: messageOf(err) },
        })
        return null
      })
    if (state === null) return
    if (state !== 'ready') {
      logger.info('engine not started with the hub: its model is not ready', {
        meta: { ...meta, state },
      })
      return
    }
    try {
      await runtime.ensureStarted(nodeId, managed)
    } catch (err) {
      logger.warn('engine not started with the hub', { meta: { ...meta, error: messageOf(err) } })
    }
  }
}
