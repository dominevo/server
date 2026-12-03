/**
 * IntegrationList — the `/integrations` table: a search box over a `DataTable`
 * whose rows expand into the integration's devices. Search matches the name and
 * the addon id.
 */
import {
  DataTable,
  DataTableFilterBar,
  TABLE_SCROLL_MAX_H,
  useDataTableFilter,
  type DataColumn,
} from '@dominevo/ui-library'
import type { JSX, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Integration } from './integration-columns'

export interface IntegrationListProps {
  readonly rows: readonly Integration[]
  readonly columns: readonly DataColumn<Integration>[]
  readonly onRowClick: (integration: Integration) => void
  readonly isExpanded: (integration: Integration) => boolean
  readonly renderExpanded: (integration: Integration) => ReactNode
}

function searchText(integration: Integration): readonly string[] {
  return [integration.name, integration.addonId]
}

function keyOf(integration: Integration): string {
  return integration.id
}

export function IntegrationList({
  rows,
  columns,
  onRowClick,
  isExpanded,
  renderExpanded,
}: IntegrationListProps): JSX.Element {
  const { t } = useTranslation()
  const filter = useDataTableFilter<Integration>(rows, { searchText })
  const search = t('integrations.search', { defaultValue: 'Search integrations…' })
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <DataTableFilterBar
        state={filter.state}
        facets={filter.facets}
        labels={{
          searchPlaceholder: search,
          searchLabel: search,
          facetsLabel: t('integrations.filters', 'Integration filters'),
          clearLabel: t('integrations.clearFilters', 'Clear filters'),
        }}
        onSearch={filter.setSearch}
        onToggleFacet={filter.toggleFacet}
        onClear={filter.clear}
      />
      <DataTable<Integration>
        columns={columns}
        rows={filter.rows}
        rowKey={keyOf}
        onRowClick={onRowClick}
        isExpanded={isExpanded}
        renderExpanded={renderExpanded}
        defaultSort={{ columnKey: 'name', dir: 'asc' }}
        maxBodyHeight={TABLE_SCROLL_MAX_H}
        emptyMessage={t('integrations.empty', { defaultValue: 'No integrations found.' })}
      />
    </div>
  )
}
