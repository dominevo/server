/**
 * The title of a message that is only about updates (planning#1678): how many are available, how
 * many were installed, and never one as the other. A catalog key, and the count it pluralises on.
 */
import type { NcTextCatalog } from './text-catalog.js'
import { latestUpdates, NC_UPDATE_OUTCOMES, type NcUpdateFact } from './update-list.js'

export interface NcUpdateTitle {
  readonly titleKey: string
  readonly count: number
  /** What the key names beside the count. */
  readonly params: Readonly<Record<string, string>>
}

/** What is available and nothing else: also the title of a burst of `*-update-available`. */
export const NC_UPDATES_AVAILABLE_TITLE_KEY = 'group.window.updates'

/**
 * `null` when there is no update. `split`: the message is one of several, so the title also says
 * which updates these are.
 */
export function updateTitleOf(
  texts: NcTextCatalog,
  facts: readonly NcUpdateFact[],
  split = false,
): NcUpdateTitle | null {
  const updates = latestUpdates(facts)
  const count = updates.length
  if (count === 0) return null
  const counts = NC_UPDATE_OUTCOMES.flatMap((outcome) => {
    const own = updates.filter((fact) => fact.outcome === outcome).length
    return own === 0 ? [] : [{ outcome, own }]
  })
  const only = counts.length === 1 ? counts[0]?.outcome : undefined
  if (only === 'available') return { titleKey: availableKey(updates, split), count, params: {} }
  if (only === 'installed') return installedTitle(updates)
  // "2 updates available, 1 installed": the first one names the thing, the others only count it.
  const words = counts.map(({ outcome, own }, index) =>
    texts.text({
      key: `update.${index === 0 ? 'count' : 'more'}.${outcome}`,
      count: own,
      vars: { count: String(own) },
    }),
  )
  return {
    titleKey: 'group.window.updates-mixed',
    count,
    params: { summaryUpdates: words.join(', ') },
  }
}

function availableKey(updates: readonly NcUpdateFact[], split: boolean): string {
  if (split && updates.every(({ part }) => part === 'addon')) {
    return 'system.state-summary.title.addon-updates'
  }
  if (split && updates.every(({ part }) => part === 'server')) {
    return 'system.state-summary.title.server-updates'
  }
  return NC_UPDATES_AVAILABLE_TITLE_KEY
}

function installedTitle(updates: readonly NcUpdateFact[]): NcUpdateTitle {
  const count = updates.length
  if (updates.every(({ part }) => part === 'addon')) {
    return { titleKey: 'system.addon-updated.title', count, params: { count: String(count) } }
  }
  const versions = new Set(updates.map(({ toVersion }) => toVersion))
  const [toVersion] = versions
  // One row per node: as many servers on one version are as many nodes updated to it.
  if (updates.every(({ part }) => part === 'server') && versions.size === 1 && toVersion) {
    return {
      titleKey: 'system.server-updated.title.nodes',
      count,
      params: { count: String(count), toVersion },
    }
  }
  return { titleKey: 'group.window.updates-installed', count, params: {} }
}
