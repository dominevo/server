/**
 * Search, filter chips, node, sort and bundle grouping of the Addons page. The
 * chips are URL-backed (`useAddonsFilters`), so they survive a reload and a
 * node switch.
 */
import { type ReactElement } from 'react'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, CHIP_OFF, CHIP_ON, Input, NodePicker, Select } from '@dominevo/ui-library'
import type { AddonsFilters } from '../../hooks/useAddonsFilters'
import { isRosterSort, type RosterSort } from '../../lib/addon-roster'

export interface AddonsToolbarProps {
  readonly filters: AddonsFilters
  readonly search: string
  readonly onSearch: (next: string) => void
  readonly selectedNodeId: string
  readonly onSelectNode: (id: string) => void
  readonly sortBy: RosterSort
  readonly onSort: (next: RosterSort) => void
  readonly grouped: boolean
  readonly onGrouped: (next: boolean) => void
  readonly updatableCount: number
  readonly errorCount: number
}

export function AddonsToolbar(props: AddonsToolbarProps): ReactElement {
  const { t } = useTranslation()
  const { filters } = props
  const noChip = !filters.anyChip
  const chips = [
    {
      id: 'all',
      label: t('addons.toolbar.all', 'All'),
      pressed: noChip,
      toggle: filters.clearChips,
    },
    {
      id: 'updatable',
      label: t('addons.toolbar.updatable', 'Updatable {{count}}', { count: props.updatableCount }),
      pressed: filters.updatableOnly,
      toggle: () => filters.setUpdatableOnly(!filters.updatableOnly),
    },
    {
      id: 'error',
      label: t('addons.toolbar.errors', 'Errors {{count}}', { count: props.errorCount }),
      pressed: filters.errorOnly,
      toggle: () => filters.setErrorOnly(!filters.errorOnly),
    },
    {
      id: 'integrations',
      label: t('admin.system.addons.integrations', 'Integrations'),
      pressed: filters.integrationsOnly,
      toggle: () => filters.setIntegrationsOnly(!filters.integrationsOnly),
    },
    {
      id: 'dev',
      label: t('admin.system.addons.dev', 'Dev'),
      pressed: filters.source === 'dev',
      toggle: () => filters.setSource(filters.source === 'dev' ? null : 'dev'),
    },
  ] as const
  return (
    <div className="space-y-2" data-testid="addons-toolbar">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1 sm:min-w-[200px]">
          <Input
            type="text"
            searchHotkey
            value={props.search}
            onChange={(event) => props.onSearch(event.target.value)}
            placeholder={t('addons.toolbar.search', 'Search installed addons…')}
            aria-label={t('addons.toolbar.searchLabel', 'Search installed addons')}
            leftSlot={<Search className="h-3.5 w-3.5" aria-hidden />}
          />
        </div>
        <NodePicker selectedNodeId={props.selectedNodeId} onSelect={props.onSelectNode} />
        <Select
          wrapperClassName="inline-block w-auto"
          aria-label={t('admin.system.addons.sort', 'Sort:')}
          value={props.sortBy}
          onChange={(event) => {
            const next = event.target.value
            if (isRosterSort(next)) props.onSort(next)
          }}
        >
          <option value="type">{t('admin.system.addons.bundlesFirst', 'Bundles first')}</option>
          <option value="name">{t('admin.system.addons.name', 'Name')}</option>
          <option value="source">{t('admin.system.addons.installSource', 'Install source')}</option>
        </Select>
      </div>
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label={t('admin.system.addons.filterInstalledAddons', 'Filter installed addons')}
      >
        {chips.map((chip) => (
          <Button
            variant="unstyled"
            key={chip.id}
            type="button"
            aria-pressed={chip.pressed}
            onClick={chip.toggle}
            className={chip.pressed ? CHIP_ON : CHIP_OFF}
          >
            {chip.label}
          </Button>
        ))}
        <Button
          variant="unstyled"
          type="button"
          aria-pressed={props.grouped}
          onClick={() => props.onGrouped(!props.grouped)}
          title={t(
            'admin.system.addons.groupMultiAddonPackagesInto',
            'Group multi-addon packages into a bundle card',
          )}
          className={props.grouped ? CHIP_ON : CHIP_OFF}
        >
          {t('addons.toolbar.bundles', 'Group bundles')}
        </Button>
      </div>
      {filters.capability !== null && (
        <div className="flex items-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1.5 text-xs">
          <span className="text-foreground-subtle">
            {t('admin.system.addons.filteringByCapability', 'Filtering by capability:')}
          </span>
          <span className="font-mono font-semibold text-primary-text">{filters.capability}</span>
          <Button
            variant="unstyled"
            type="button"
            onClick={filters.clearCapability}
            className="ml-auto text-xs text-foreground-subtle underline hover:text-foreground"
          >
            {t('admin.system.addons.clear', 'Clear')}
          </Button>
        </div>
      )}
    </div>
  )
}
