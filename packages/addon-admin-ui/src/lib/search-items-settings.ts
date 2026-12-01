/**
 * System and addon settings as global-search items (planning#810): one item per section and per
 * field of `addonSettings.listSettingsIndex`. The label is the setting's name; its description is
 * `secondary` text, matched only when the name did not, so a name hit always outranks a
 * description hit. The subtitle reads `page > section`; the path is the page that draws it with
 * `?section=` / `&field=` for the deep link.
 */
import type { SettingsIndexEntry } from '@dominevo/types'
import type { SearchItem } from './global-search'
import { resolveSettingsSurface, withSettingsTarget, type SettingsPage } from './settings-surface'

export type SettingsPageLabels = Readonly<Record<SettingsPage, string>>

export function buildSettingsSearchItems(
  entries: readonly SettingsIndexEntry[],
  labels: SettingsPageLabels,
): readonly SearchItem[] {
  return entries.map((entry): SearchItem => {
    const surface = resolveSettingsSurface(entry)
    // The Addons fallback names the addon, so two addons' "General" sections tell apart.
    const page = surface.fallback
      ? `${labels[surface.page]} › ${entry.addonId}`
      : labels[surface.page]
    const subtitle = [page, ...(entry.fieldKey !== undefined ? [entry.section.title] : [])].join(
      ' › ',
    )
    return {
      key: `setting:${entry.addonId}/${entry.cap}/${entry.scope}/${entry.sectionId}/${entry.fieldKey ?? ''}`,
      domain: 'setting',
      label: entry.label,
      subtitle,
      // The key is what an operator pasting a name from a log types.
      keywords: [entry.fieldKey ?? entry.sectionId],
      ...(entry.description !== undefined ? { secondary: [entry.description] } : {}),
      path: withSettingsTarget(surface.path, entry.sectionId, entry.fieldKey),
    }
  })
}
