import type { IScopedLogger } from '@dominevo/types'
import type { NcNodeDirectoryAnswer } from './state-summary/state-summary-service.js'

/** A node's operator-given name, or undefined when none is known. */
export type NcNodeNameLookup = (nodeId: string) => string | undefined

/** A refresh is not repeated inside this window: node events arrive in bursts. */
export const NODE_NAMES_REFRESH_MIN_INTERVAL_MS = 30_000

/** What a read of names answered. `complete: false`: names it does not list are kept. */
export interface NcNamesAnswer {
  readonly names: ReadonlyMap<string, string>
  readonly complete: boolean
}

export interface NcNamesDeps<T> {
  readonly read?: () => Promise<T>
  readonly logger: Pick<IScopedLogger, 'debug'>
  readonly now: () => number
}

export type NcNodeNamesDeps = NcNamesDeps<NcNodeDirectoryAnswer>

/**
 * Names mirrored in memory (D49).
 *
 * The intake reads {@link NcNames.name} synchronously and never waits: the map
 * is refreshed OFF the event path (`refresh()` is fire-and-forget), a failed
 * read keeps what was known, and an unknown one is worded with its id.
 */
export class NcNames {
  private names: ReadonlyMap<string, string> = new Map()
  private lastRefreshAt = Number.NEGATIVE_INFINITY
  private refreshing = false

  /** `what` names the mirror in its log line. */
  constructor(
    private readonly deps: NcNamesDeps<NcNamesAnswer>,
    private readonly what: string,
  ) {}

  name(id: string): string | undefined {
    return this.names.get(id)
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
        this.names = answer.complete ? answer.names : new Map([...this.names, ...answer.names])
      })
      .catch((err: unknown) => {
        this.deps.logger.debug(`${this.what} names unavailable — notifying with the id`, {
          meta: { error: String(err) },
        })
      })
      .finally(() => {
        this.refreshing = false
      })
  }
}

/** The node directory's display names. */
export class NcNodeNames extends NcNames {
  constructor({ read, ...deps }: NcNodeNamesDeps) {
    super(read === undefined ? deps : { ...deps, read: () => read().then(namesOfNodes) }, 'node')
  }
}

function namesOfNodes({ nodes, complete }: NcNodeDirectoryAnswer): NcNamesAnswer {
  return {
    names: new Map(nodes.flatMap(({ id, name }) => (name ? [[id, name] as const] : []))),
    complete,
  }
}
