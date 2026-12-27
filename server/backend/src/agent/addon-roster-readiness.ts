/**
 * Does the list of addons in `$agent.status` name everything this node has (planning#1678)?
 *
 * The service answers before the first addon is loaded, and a delivery takes an addon off the list
 * until the reload that follows it puts it back. The hub closes the updates of what an answer does
 * not name, so the node says when its answer cannot be read that way. Its own loads decide it,
 * never a clock.
 */
export interface AddonRosterReadiness {
  /** The load of the boot. Until it has finished the list is not complete, whatever else ran. */
  readonly boot: <T>(load: () => Promise<T>) => Promise<T>
  /** A later pass over what is installed: it puts back what was taken off before it began. */
  readonly reload: <T>(load: () => Promise<T>) => Promise<T>
  /** Installed addons were taken off the list: a reload has to follow. */
  readonly evicted: () => void
  readonly complete: () => boolean
}

export function createAddonRosterReadiness(): AddonRosterReadiness {
  let booted = false
  let loading = 0
  let evictions = 0
  let restored = 0

  const reload = async <T>(load: () => Promise<T>): Promise<T> => {
    const before = evictions
    loading += 1
    try {
      const answer = await load()
      restored = Math.max(restored, before)
      return answer
    } finally {
      loading -= 1
    }
  }

  return {
    boot: async (load) => {
      const answer = await reload(load)
      booted = true
      return answer
    },
    reload,
    evicted: () => {
      evictions += 1
    },
    complete: () => booted && loading === 0 && restored === evictions,
  }
}
