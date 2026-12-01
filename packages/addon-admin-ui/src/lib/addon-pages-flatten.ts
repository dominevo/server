import type { AddonPageInfo as ServerAddonPageInfo } from '@dominevo/types'

export interface AddonPageInfo {
  readonly id: string
  readonly addonId: string
  readonly label: string
  readonly icon: string
  readonly path: string
  readonly remoteName: string
  readonly bundle: string
  readonly bundleUrl: string
  /** Versioned URL of the page's utilities-only stylesheet, when it declares one. */
  readonly utilitiesCssUrl?: string
  /** Sidebar docking (see addon-pages-source cap): well-known or custom section id. */
  readonly section?: string
  /** Label for a custom `section` id. */
  readonly sectionLabel?: string
}

/**
 * Flatten the nested tRPC response into a flat AddonPageInfo, de-duplicating
 * by `(addonId, page.id)`.
 *
 * The hub aggregator already collapses pages reported by multiple nodes, but
 * `addon-pages-source` is a collection cap: an addon deployed on the hub-local
 * child AND a remote agent registers one provider per node, each reporting the
 * same addon id + page declaration. This frontend dedup is a defensive guard
 * (e.g. against a stale cached response served before a hub redeploy) so the
 * sidebar never renders the same page twice with duplicate React keys.
 */
export function flattenPages(raw: readonly ServerAddonPageInfo[]): readonly AddonPageInfo[] {
  const seen = new Set<string>()
  const seenPaths = new Set<string>()
  // Pass 1 — entries whose provider addonId plausibly OWNS the page
  // (normalized addonId appears in the MF remoteName, e.g. `model-studio`
  // ↔ `addon_model_studio_page`). Pass 2 — the rest. This drops ghost
  // duplicates where a same-cap provider call was answered by ANOTHER
  // addon's provider (the un-hinted agent-child-forward leg): the ghost
  // carries the wrong addonId, so the owning entry wins the path slot and
  // its bundleUrl points at the correct addon.
  const owns = (item: ServerAddonPageInfo): boolean =>
    item.page.remoteName.includes(item.addonId.replace(/[^a-zA-Z0-9]+/g, '_'))
  const ordered = [...raw.filter(owns), ...raw.filter((item) => !owns(item))]
  const out: AddonPageInfo[] = []
  for (const item of ordered) {
    const key = `${item.addonId}::${item.page.id}`
    if (seen.has(key)) continue
    if (seenPaths.has(item.page.path)) continue
    seen.add(key)
    seenPaths.add(item.page.path)
    out.push({
      id: item.page.id,
      addonId: item.addonId,
      label: item.page.label,
      icon: item.page.icon,
      path: item.page.path,
      remoteName: item.page.remoteName,
      bundle: item.page.bundle,
      bundleUrl: item.bundleUrl,
      ...(item.utilitiesCssUrl !== undefined ? { utilitiesCssUrl: item.utilitiesCssUrl } : {}),
      ...(item.page.section !== undefined ? { section: item.page.section } : {}),
      ...(item.page.sectionLabel !== undefined ? { sectionLabel: item.page.sectionLabel } : {}),
    })
  }
  return out
}
