/**
 * The Addons list: titled sections (Updates available, Integrations, Services,
 * System), each as a card grid or as a table. The two layouts split the list the
 * same way, so switching never moves an addon to another section.
 */
import { type ReactElement } from 'react'
import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  DataTable,
  TABLE_SCROLL_MAX_H,
  TEXT_SECTION_LABEL,
  type DataColumn,
} from '@dominevo/ui-library'
import { type AddonRowModel, SECTION_ORDER, groupBySection } from '../../lib/addon-row-model'
import type { RosterSection } from '../../lib/addon-roster'
import type { AddonsView } from '../../hooks/useAddonsViewPreference'
import { AddonBadges, AddonCard, AddonVersionText } from './AddonCard'
import { AddonIconTile, AddonRetryButton, AddonStatusChip, addonFailure } from './AddonCardParts'

export interface AddonsSectionsProps {
  readonly rows: readonly AddonRowModel[]
  readonly view: AddonsView
  readonly bulkPending: boolean
  readonly onOpen: (key: string) => void
  readonly onUpdate: (row: AddonRowModel, version: string) => void
}

function useSectionTitle(): (section: RosterSection) => string {
  const { t } = useTranslation()
  return (section) =>
    ({
      updates: t('addons.sections.updates', 'Updates available'),
      integrations: t('addons.sections.integrations', 'Integrations'),
      services: t('addons.sections.services', 'Services'),
      system: t('addons.sections.system', 'System'),
    })[section]
}

function useColumns(props: AddonsSectionsProps): readonly DataColumn<AddonRowModel>[] {
  const { t } = useTranslation()
  return [
    {
      key: 'name',
      mobile: 'primary',
      header: t('addons.table.name', 'Addon'),
      sortValue: (row) => row.name.toLowerCase(),
      render: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <AddonIconTile item={row.item} size="sm" />
          <span className="min-w-0 truncate font-medium text-foreground">{row.name}</span>
          <AddonBadges row={row} />
        </span>
      ),
    },
    {
      key: 'status',
      mobile: 'keep',
      header: t('addons.table.status', 'Status'),
      sortValue: (row) => row.status,
      render: (row) => {
        const failure = addonFailure(row.item)
        return (
          <div className="flex items-center gap-2">
            <AddonStatusChip status={row.status} />
            {failure !== null && (
              <AddonRetryButton
                packageName={row.packageName}
                retrying={failure.addon.health?.retrying === true}
              />
            )}
          </div>
        )
      },
    },
    {
      key: 'version',
      mobile: 'detail',
      header: t('addons.table.version', 'Version'),
      notSortableReason: t('addons.table.versionNotSortable', 'Versions are not ordered here'),
      render: (row) => <AddonVersionText row={row} />,
    },
    {
      key: 'nodes',
      mobile: 'hidden',
      header: t('addons.table.nodes', 'Nodes'),
      sortValue: (row) => row.nodes?.total ?? null,
      render: (row) => (row.nodes === null ? '—' : `${row.nodes.synced}/${row.nodes.total}`),
    },
    {
      key: 'update',
      mobile: 'keep',
      header: '',
      align: 'right',
      notSortableReason: t('addons.table.actionsNotSortable', 'Actions'),
      render: (row) =>
        row.update === undefined ? null : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={props.bulkPending || row.status === 'updating'}
            onClick={(event) => {
              event.stopPropagation()
              props.onUpdate(row, row.update ?? row.version)
            }}
          >
            <Download className="h-3 w-3" aria-hidden />
            {t('addons.addonCard.update', 'Update')}
          </Button>
        ),
    },
  ]
}

function SectionTable(props: AddonsSectionsProps & { readonly rows: readonly AddonRowModel[] }) {
  const columns = useColumns(props)
  return (
    <DataTable
      columns={columns}
      rows={props.rows}
      rowKey={(row) => row.key}
      onRowClick={(row) => props.onOpen(row.key)}
      maxBodyHeight={TABLE_SCROLL_MAX_H}
    />
  )
}

export function AddonsSections(props: AddonsSectionsProps): ReactElement {
  const title = useSectionTitle()
  const bySection = groupBySection(props.rows)
  return (
    <div className="space-y-4">
      {SECTION_ORDER.map((section) => {
        const rows = bySection.get(section)
        if (rows === undefined || rows.length === 0) return null
        const headingId = `addons-section-${section}`
        return (
          <section
            key={section}
            aria-labelledby={headingId}
            data-testid={headingId}
            className="min-w-0 space-y-2"
          >
            <h2 id={headingId} className={TEXT_SECTION_LABEL}>
              {title(section)} · {rows.length}
            </h2>
            {props.view === 'table' ? (
              <SectionTable {...props} rows={rows} />
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
                {rows.map((row) => (
                  <AddonCard
                    key={row.key}
                    row={row}
                    busy={props.bulkPending}
                    onOpen={() => props.onOpen(row.key)}
                    onUpdate={(version) => props.onUpdate(row, version)}
                  />
                ))}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
