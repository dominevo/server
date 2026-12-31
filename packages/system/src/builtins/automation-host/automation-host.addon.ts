/**
 * The `automation-host` builtin (D1339): runs the automations made in the app (Customize links and
 * editor automations without a "Run code" step) in ONE isolated runner, fed by `core-blocks` like
 * the composer (D659). Alone in its group: a crash respawns nothing else (D29). Hub-only.
 *
 * Each block calls and logs as `core-block-<id>`, as it did with a process of its own.
 * Answered to `core-blocks` alone: a call without its stamp is refused.
 */
import {
  type AutomationHost,
  type AutomationHostApplyInput,
  automationHostCapability,
  automationHostOf,
  BaseAddon,
  coreBlockAddonId,
  CORE_BLOCKS_ADDON_ID,
  type IAutomationHostProvider,
  isStampedAs,
  type ProviderRegistration,
} from '@dominevo/types'
import { randomUUID } from 'node:crypto'
import { AutomationRuntimes } from './automation-runtimes.js'

export class AutomationHostAddon extends BaseAddon<Record<string, never>> {
  private runtimes: AutomationRuntimes | null = null
  private readonly instanceId: string = randomUUID()
  /** The set last applied, so that a change is logged and an unchanged repeat is not. */
  private applied = ''
  private readonly onRejection = (reason: unknown): void => this.runtimes?.unhandled(reason)

  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const actAs = this.ctx.kernel.actAs
    if (actAs === undefined) {
      throw new Error('automation-host: this kernel cannot call as a core block')
    }
    const runtimes = new AutomationRuntimes({
      hostOf: (blockId): AutomationHost => {
        const id = coreBlockAddonId(blockId)
        const acting = actAs(id)
        return automationHostOf({
          id,
          api: acting.api,
          eventBus: this.ctx.eventBus,
          logger: acting.logger,
        })
      },
      now: () => Date.now(),
      logger: this.ctx.logger,
    })
    this.runtimes = runtimes
    process.on('unhandledRejection', this.onRejection)
    this.ctx.logger.info('automation host ready — waiting for core-blocks to apply the automations')
    return [{ capability: automationHostCapability, provider: this.buildProvider() }]
  }

  protected async onShutdown(): Promise<void> {
    this.runtimes?.shutdown()
    process.off('unhandledRejection', this.onRejection)
    this.runtimes = null
  }

  private buildProvider(): IAutomationHostProvider {
    return {
      ping: async (input) => {
        this.answerOnlyCoreBlocks(input, 'ping')
        return { instanceId: this.instanceId }
      },
      applyBlocks: async (input) => {
        this.answerOnlyCoreBlocks(input, 'applyBlocks')
        if (this.runtimes === null) throw new Error('automation-host: not initialized')
        this.logApply(input)
        return this.runtimes.apply(input)
      },
    }
  }

  private answerOnlyCoreBlocks(input: { callerAddonId?: string }, method: string): void {
    if (isStampedAs(input, CORE_BLOCKS_ADDON_ID)) return
    this.ctx.logger.warn('refused: the automation host answers core-blocks alone', {
      meta: { method, caller: input.callerAddonId ?? 'unknown' },
    })
    throw new Error(`automation-host: "${method}" is answered to core-blocks alone`)
  }

  private logApply(input: AutomationHostApplyInput): void {
    const set = JSON.stringify([
      input.blocks.map((block) => [block.id, block.updatedAt]),
      input.restartBlockIds,
    ])
    const meta = { caller: input.callerAddonId, automations: input.blocks.length }
    if (set === this.applied) {
      this.ctx.logger.debug('automations applied, unchanged', { meta })
      return
    }
    this.applied = set
    this.ctx.logger.info('automations applied', { meta })
  }
}

export default AutomationHostAddon
