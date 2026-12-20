import type { IScopedLogger } from '@dominevo/types'
import type { NcNodeDirectoryAnswer } from './state-summary/state-summary-service.js'

/** A node's operator-given name, or undefined when none is known. */
export type NcNodeNameLookup = (nodeId: string) => string | undefined

/** A refresh is not repeated inside this window: node events arrive in bursts. */
export const NODE_NAMES_REFRESH_MIN_INTERVAL_MS = 30_000

export interface NcNodeNamesDeps {
  readonly read?: () => Promise<NcNodeDirectoryAnswer>
  readonly logger: Pick<IScopedLogger, 'debug'>
  readonly now: () => number
}

/**
 * The node directory's display names, mirrored in memory (D49).
 *
 * The intake reads {@link NcNodeNames.name} synchronously and never waits: the
 * map is refreshed OFF the event path (`refresh()` is fire-and-forget), a failed
 * read keeps what was known, and an unknown node is worded with its id.
 */
export class NcNodeNames {
  private names: ReadonlyMap<string, string> = new Map()
  private lastRefreshAt = Number.NEGATIVE_INFINITY
  private refreshing = false

  constructor(private readonly deps: NcNodeNamesDeps) {}

  name(nodeId: string): string | undefined {
    return this.names.get(nodeId)
  }

  /** Kick a throttled refresh; never throws, never awaited by the event path. */
  refresh(): void {
    const read = this.deps.read
    if (read === undefined || this.refreshing) return
    const at = this.deps.now()
    if (at - this.lastRefreshAt < NODE_NAMES_REFRESH_MIN_INTERVAL_MS) return
    this.refreshing = true
    this.lastRefreshAt = at
    // `Promise.resolve().then` so a read that throws synchronously is a failed
    // read like any other, never an exception on the event path.
    void Promise.resolve()
      .then(read)
      .then((answer) => {
        // A partial answer (`complete: false`) must not drop names it did not list.
        const next = new Map<string, string>(answer.complete ? [] : this.names)
        for (const node of answer.nodes) {
          if (node.name !== undefined && node.name.length > 0) next.set(node.id, node.name)
        }
        this.names = next
      })
      .catch((err: unknown) => {
        this.deps.logger.debug('node names unavailable — notifying with the id', {
          meta: { error: String(err) },
        })
      })
      .finally(() => {
        this.refreshing = false
      })
  }
}
