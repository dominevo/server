/**
 * System -> Addon settings (planning#897): one addon's cluster-wide settings, picked from the
 * addons that have some. The form is the addon dialog's Settings tab (`AddonClusterSettings`),
 * not a second path. The addon is `?addon=<id>`; a global-search hit adds `&section=&field=`,
 * which the shell's `SettingsDeepLink` scrolls to and highlights once the form has rendered.
 *
 * Desktop: a searchable list beside the form. Phone: a select above it.
 */
import {
  DataTable,
  DataTableFilterBar,
  EmptyState,
  ErrorBox,
  SectionCard,
  Select,
  Skeleton,
  TABLE_SCROLL_MAX_H,
  useAddonSettingsListSettingsIndex,
  useAddonsList,
  useDataTableFilter,
  type DataTableFilterConfig,
} from '@dominevo/ui-library'
import { SlidersHorizontal } from 'lucide-react'
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AdminPage } from '../../components/AdminPage'
import { AddonClusterSettings } from '../../components/addons/AddonClusterSettings'
import { addonsWithClusterSettings, selectedAddonOf } from '../../lib/addon-settings-page'
import { ADDON_SETTINGS_PARAM } from '../../lib/settings-surface'

interface AddonSettingsRow {
  readonly id: string
  readonly name: string
}

const FILTER_CONFIG: DataTableFilterConfig<AddonSettingsRow> = {
  searchText: (row) => [row.name, row.id],
}

export interface AddonSettingsPageProps {
  /** Body only: the Addons page above owns the header and the tab strip. */
  readonly embedded?: boolean
}

export function AddonSettingsPage({ embedded = false }: AddonSettingsPageProps = {}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const indexQ = useAddonSettingsListSettingsIndex({}, { staleTime: 60_000 })
  const { data: addonList } = useAddonsList(undefined)

  const rows = useMemo<readonly AddonSettingsRow[]>(() => {
    const names = new Map<string, string>()
    for (const entry of addonList ?? []) {
      const id = entry.manifest?.id
      if (id) names.set(id, entry.manifest?.name ?? id)
    }
    return addonsWithClusterSettings(indexQ.data?.entries ?? [])
      .map((id) => ({ id, name: names.get(id) ?? id }))
      .toSorted((a, b) => a.name.localeCompare(b.name))
  }, [indexQ.data, addonList])

  const selected = selectedAddonOf(
    params.get(ADDON_SETTINGS_PARAM),
    rows.map((r) => r.id),
  )
  // Switching addon drops the deep link's `section` / `field`: they named a place in the addon
  // the operator is leaving. A page opened from a link keeps them, since the URL is untouched.
  const select = useCallback(
    (id: string) => {
      if (id === selected) return
      // The Addons page's own `?tab=` stays: this page is its Settings tab.
      setParams(
        (prev) => {
          const next = new URLSearchParams()
          const tab = prev.get('tab')
          if (tab !== null) next.set('tab', tab)
          next.set(ADDON_SETTINGS_PARAM, id)
          return next
        },
        { replace: true },
      )
    },
    [setParams, selected],
  )
  const filter = useDataTableFilter(rows, FILTER_CONFIG)

  const body = (() => {
    if (indexQ.isLoading) return <Skeleton className="h-40 w-full" />
    if (indexQ.isError) {
      return (
        <ErrorBox
          message={t('system.addonSettings.loadFailed', 'The settings index did not answer.')}
          onRetry={() => void indexQ.refetch()}
        />
      )
    }
    if (rows.length === 0 || selected === null) {
      return (
        <EmptyState
          icon={SlidersHorizontal}
          title={t('system.addonSettings.empty', 'No addon has cluster-wide settings')}
        />
      )
    }
    const selectedName = rows.find((r) => r.id === selected)?.name ?? selected
    return (
      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        {rows.length > 1 && (
          <>
            <div className="md:hidden">
              <Select
                aria-label={t('system.addonSettings.pick', 'Addon')}
                value={selected}
                options={rows.map((r) => ({ value: r.id, label: r.name }))}
                onChange={(e) => select(String(e.target.value))}
              />
            </div>
            <div className="hidden w-72 shrink-0 space-y-2 md:block">
              <DataTableFilterBar
                state={filter.state}
                facets={filter.facets}
                labels={{
                  searchPlaceholder: t('system.addonSettings.search', 'Search addons'),
                  searchLabel: t('system.addonSettings.search', 'Search addons'),
                  facetsLabel: t('system.addonSettings.facets', 'Addon filters'),
                  clearLabel: t('system.addonSettings.clear', 'Clear'),
                }}
                onSearch={filter.setSearch}
                onToggleFacet={filter.toggleFacet}
                onClear={filter.clear}
              />
              <DataTable
                columns={[
                  {
                    key: 'name',
                    header: t('system.addonSettings.addon', 'Addon'),
                    mobile: 'primary',
                    sortValue: (r: AddonSettingsRow) => r.name,
                    render: (r: AddonSettingsRow) => r.name,
                  },
                ]}
                rows={filter.rows}
                rowKey={(r) => r.id}
                onRowClick={(r) => select(r.id)}
                rowClassName={(r) => (r.id === selected ? 'bg-primary/10' : undefined)}
                minWidthPx={0}
                maxBodyHeight={TABLE_SCROLL_MAX_H}
                defaultSort={{ columnKey: 'name', dir: 'asc' }}
                emptyMessage={t('system.addonSettings.noMatch', 'No addon matches')}
              />
            </div>
          </>
        )}
        <div className="min-w-0 flex-1" data-testid="addon-settings-form">
          <SectionCard headingId="addon-settings-heading" title={selectedName}>
            <div className="p-3">
              <AddonClusterSettings
                key={selected}
                addonId={selected}
                showAll
                onOpen={(h) => navigate(h)}
              />
            </div>
          </SectionCard>
        </div>
      </div>
    )
  })()

  return (
    <AdminPage
      embedded={embedded}
      icon={SlidersHorizontal}
      title={t('system.addonSettings.title', 'Addon settings')}
      subtitle={t(
        'system.addonSettings.subtitle',
        'Cluster-wide settings — one value for every node. Per-node settings live under Cluster → the node → Settings.',
      )}
    >
      {body}
    </AdminPage>
  )
}
