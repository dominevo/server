/**
 * Which add-ons look for TVs on the network (planning#1541). Each device provider says it itself in
 * its status; what does not answer is reported as such, never as "does not look for TVs".
 */
import {
  bareAddonId,
  type DiscoverySubject,
  errMsg,
  type IScopedLogger,
  readErrorI18n,
} from '@dominevo/types'

/** A provider that does not say within this is one that does not answer. */
const STATUS_TIMEOUT_MS = 5_000
const SUBJECT: DiscoverySubject = 'video-player'

/** Whether a manifest declares a device provider: an entry is a name, or an object with one. */
export function declaresDeviceProvider(capabilities: readonly unknown[]): boolean {
  return capabilities.some((entry) => {
    const name = typeof entry === 'object' && entry !== null && 'name' in entry ? entry.name : entry
    return name === 'device-provider'
  })
}

export interface RegisteredProvider {
  readonly addonId: string
  /** The operator switched the provider off. */
  readonly disabled: boolean
}

export interface TvProvidersDeps {
  readonly registered: () => readonly RegisteredProvider[]
  /** Add-ons on this hub that bring a device provider, running or not. */
  readonly installed: () => Promise<readonly string[]>
  readonly findsOf: (addonId: string) => Promise<readonly DiscoverySubject[]>
  /** Where a new device of the add-on would go; refuses with a coded error when it cannot go anywhere. */
  readonly planOwner: (addonId: string) => Promise<unknown>
  readonly logger: IScopedLogger
}

/**
 * `ready` looks for TVs, `off` would but is switched off, `other` does not, `unanswered` was not
 * heard, so nobody knows.
 */
export type TvProviderState = 'ready' | 'off' | 'other' | 'unanswered'

export interface TvProviderCensus {
  readonly ready: readonly string[]
  readonly off: readonly string[]
  readonly unanswered: readonly string[]
  /** False when the list of installed add-ons could not be read. */
  readonly complete: boolean
}

async function answered<T>(ask: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('no answer in time')), STATUS_TIMEOUT_MS)
  })
  try {
    return await Promise.race([ask, late])
  } finally {
    clearTimeout(timer)
  }
}

export class TvProviders {
  constructor(private readonly deps: TvProvidersDeps) {}

  async stateOf(addonId: string): Promise<TvProviderState> {
    const provider = this.deps.registered().find((p) => p.addonId === addonId)
    if (provider === undefined) return 'unanswered'
    try {
      if (!(await answered(this.deps.findsOf(addonId))).includes(SUBJECT)) return 'other'
    } catch (err) {
      this.deps.logger.info('tv search: a device provider did not say what it finds', {
        tags: { addonId },
        meta: { error: errMsg(err) },
      })
      return 'unanswered'
    }
    return provider.disabled || (await this.integrationIsOff(addonId)) ? 'off' : 'ready'
  }

  async census(): Promise<TvProviderCensus> {
    const registered = this.deps.registered().map((p) => p.addonId)
    const running = new Set(registered.map(bareAddonId))
    let missing: readonly string[] = []
    let complete = true
    try {
      missing = (await this.deps.installed()).filter((id) => !running.has(bareAddonId(id)))
    } catch (err) {
      complete = false
      this.deps.logger.warn('tv search: the installed add-ons could not be read', {
        meta: { error: errMsg(err) },
      })
    }
    const states = await Promise.all(
      registered.map(async (addonId) => ({ addonId, state: await this.stateOf(addonId) })),
    )
    const having = (state: TvProviderState): readonly string[] =>
      states.filter((s) => s.state === state).map((s) => s.addonId)
    return {
      ready: having('ready'),
      off: having('off'),
      unanswered: [...having('unanswered'), ...missing],
      complete,
    }
  }

  /** Only a clear "it is switched off" counts: any other trouble shows when a TV is added. */
  private async integrationIsOff(addonId: string): Promise<boolean> {
    try {
      await answered(this.deps.planOwner(addonId))
      return false
    } catch (err) {
      return readErrorI18n(err)?.code === 'system.device-owner-disabled'
    }
  }
}
