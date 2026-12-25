/** The widgets the installed addons bring to a dashboard, by addon. */
import {
  useOptionalWidgetRegistry,
  type WidgetMetadataEntry,
  type WidgetRegistry,
} from '@dominevo/ui-library'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useInstalledAddons } from '../data/use-installed-addons'
import { readAddonWidget } from '../widgets/use-addon-widgets'

export interface AddonGroup {
  readonly addonId: string
  readonly name: string
  readonly widgets: readonly ListedWidget[]
}

export interface ListedWidget {
  readonly entry: WidgetMetadataEntry
  /** Built for a newer page: it is listed, and cannot be added. */
  readonly needsUpdate: boolean
}

export type AddonOffers =
  | { readonly status: 'pending' }
  | { readonly status: 'failed'; readonly retry: () => void }
  | { readonly status: 'answered'; readonly groups: readonly AddonGroup[] }

function listedWidgets(registry: WidgetRegistry): readonly ListedWidget[] {
  return registry.listAll().flatMap(({ widgetId }) => {
    const read = readAddonWidget(registry, widgetId)
    if (read.status !== 'ok' && read.status !== 'newer') return []
    return [{ entry: read.entry, needsUpdate: read.status === 'newer' }]
  })
}

const canAdd = ({ widgets }: AddonGroup): boolean => widgets.some((one) => !one.needsUpdate)

/** By name, an addon with nothing to add last: the hub lists them as they happened to start. */
function groupsOf(
  widgets: readonly ListedWidget[],
  names: ReadonlyMap<string, string>,
  language: string,
): readonly AddonGroup[] {
  const addonIds = [...new Set(widgets.map(({ entry }) => entry.addonId))]
  return addonIds
    .map((addonId) => ({
      addonId,
      name: names.get(addonId) ?? addonId,
      widgets: widgets
        .filter(({ entry }) => entry.addonId === addonId)
        .toSorted((a, b) => (a.entry.order ?? 0) - (b.entry.order ?? 0)),
    }))
    .toSorted(
      (a, b) => Number(canAdd(b)) - Number(canAdd(a)) || a.name.localeCompare(b.name, language),
    )
}

export function useAddonOffers(): AddonOffers {
  const { i18n } = useTranslation()
  const registry = useOptionalWidgetRegistry()
  const installed = useInstalledAddons()
  return useMemo(() => {
    // Without a registry nothing will ever answer.
    if (!registry) return { status: 'answered', groups: [] }
    if (registry.listState === 'failed') return { status: 'failed', retry: registry.reload }
    if (registry.listState === 'pending' || installed.status === 'pending')
      return { status: 'pending' }
    // Without the names of the addons their ids are what is left.
    const names = new Map(installed.addons.map(({ id, name }) => [id, name]))
    return {
      status: 'answered',
      groups: groupsOf(listedWidgets(registry), names, i18n.language),
    }
  }, [registry, installed, i18n.language])
}
