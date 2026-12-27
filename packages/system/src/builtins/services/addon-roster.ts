/** The installed addons that offer services, running or not: an addon that is off is named, not forgotten. */
import type { IScopedLogger } from '@dominevo/types'
import { RestingSources, SERVICE_ROSTER_TIMEOUT_MS, waitAtMost } from './source-patience.js'

const ROSTER = 'addon roster'

export interface InstalledSources {
  readonly addonIds: readonly string[]
  /** `false`: the roster was never read, so an addon that is off may be missing here. */
  readonly known: boolean
}

export class AddonRoster {
  private last: InstalledSources = { addonIds: [], known: false }
  private readonly resting = new RestingSources()

  constructor(
    private readonly read: () => Promise<readonly string[]>,
    private readonly logger: IScopedLogger,
  ) {}

  /** The roster now; while it cannot be read, the last one, and every addon seen `running` since. */
  async installed(running: readonly string[]): Promise<InstalledSources> {
    const read = this.resting.isResting(ROSTER)
      ? null
      : await waitAtMost(SERVICE_ROSTER_TIMEOUT_MS, this.read)
    if (read !== null && read.status !== 'ok') {
      if (read.status === 'hung') this.resting.rest(ROSTER)
      this.logger.warn('addon roster unavailable: an addon that is off may not be named', {
        meta: { error: read.status === 'failed' ? read.error : 'no answer in time' },
      })
    }
    const base = read?.status === 'ok' ? { addonIds: read.value, known: true } : this.last
    this.last = { ...base, addonIds: [...new Set([...base.addonIds, ...running])] }
    return this.last
  }
}
