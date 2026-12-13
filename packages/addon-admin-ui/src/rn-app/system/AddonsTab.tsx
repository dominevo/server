/**
 * AddonsTab — every addon installed on the hub: its status, its package version and whether a newer
 * one exists. The list is `addons.list`; the update badges come from `addons.listUpdates` and appear
 * when it answers, so a slow registry never holds the list back.
 */
import React, { useState } from 'react'
import {
  DataListRow,
  EmptyState,
  FilterChips,
  SearchField,
  Section,
  matchesQuery,
  type DataListRowBadge,
  type FilterChipOption,
} from '@dominevo/viewer-kit'
import {
  ReadErrorRow,
  ReadGate,
  Screen,
  ScreenBody,
  rowTone,
  useRefreshAction,
} from '../shared/AdminUi.js'
import { addonAssetPath } from '../shared/addon-icons-model.js'
import { BAR_GLYPH, GLYPH } from '../shared/glyphs.js'
import { known } from '../shared/read-model.js'
import { useAssetThumbnail } from '../shared/use-addon-logos.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { Translate } from '../i18n/index.js'
import {
  buildAddonRows,
  filterAddonRows,
  isAddonFilter,
  type AddonFilter,
  type AddonRow,
} from './addons-model.js'
import type { AddonsData } from './system-api.js'

export interface AddonsTabProps {
  /** The section's tab strip, drawn under the toolbar. */
  readonly tabs: React.ReactNode
  readonly data: AddonsData
  readonly onOpenAddon: (addonId: string) => void
}

function updateBadges(row: AddonRow, t: Translate): readonly DataListRowBadge[] | undefined {
  if (row.update === null) return undefined
  const version = row.update.latestVersion
  return row.update.blocked
    ? [
        {
          label: t('system.addons.updateHeld', { version }),
          tone: 'warning',
          icon: BAR_GLYPH.locked,
        },
      ]
    : [
        {
          label: t('system.addons.updateTo', { version }),
          tone: 'info',
          icon: BAR_GLYPH.update,
        },
      ]
}

export function AddonsTab({ tabs, data, onOpenAddon }: AddonsTabProps): React.JSX.Element {
  const t = useAdminT()
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<readonly AddonFilter[]>([])
  const refresh = useRefreshAction(data.reloadAll)
  const thumbnail = useAssetThumbnail()
  const updates = known(data.updates.state)
  const chips: readonly FilterChipOption[] = [
    { id: 'updates', label: t('system.addons.filterUpdates') },
    { id: 'problems', label: t('system.addons.filterProblems') },
  ]
  const clear = (): void => {
    setSearch('')
    setFilters([])
  }

  return (
    <Screen title={t('system.title')} actions={[refresh]}>
      {tabs}
      <ScreenBody>
        <ReadGate read={data.addons} label={t('system.tabs.addons')} skeletons={4}>
          {(addons) => {
            if (addons.length === 0) {
              return (
                <EmptyState
                  icon={BAR_GLYPH.addons}
                  title={t('system.addons.emptyTitle')}
                  body={t('system.addons.emptyBody')}
                />
              )
            }
            const rows = filterAddonRows(buildAddonRows(addons, updates), filters, (text) =>
              matchesQuery(text, search),
            )
            return (
              <>
                <SearchField
                  value={search}
                  onChange={setSearch}
                  placeholder={t('system.addons.search')}
                />
                <FilterChips
                  options={chips}
                  selected={filters}
                  onChange={(next) => setFilters(next.filter(isAddonFilter))}
                />
                {data.updates.state.status === 'error' ? (
                  <ReadErrorRow label={t('system.addons.updates')} onRetry={data.updates.reload} />
                ) : null}
                {rows.length === 0 ? (
                  <EmptyState
                    icon={BAR_GLYPH.search}
                    title={t('system.addons.noMatchTitle')}
                    action={{
                      label: t('system.addons.clearFilters'),
                      onPress: clear,
                    }}
                  />
                ) : (
                  <Section>
                    {rows.map((row) => (
                      <DataListRow
                        key={row.addon.id}
                        title={row.addon.name}
                        subtitle={`${row.addon.packageName} ${row.addon.packageVersion}`}
                        thumbnail={thumbnail(
                          row.addon.iconAsset === null
                            ? null
                            : addonAssetPath(row.addon.id, row.addon.iconAsset),
                          GLYPH.addon,
                        )}
                        badges={updateBadges(row, t)}
                        status={rowTone(row.status)}
                        statusLabel={t(`home.status.${row.status}`)}
                        onPress={() => onOpenAddon(row.addon.id)}
                      />
                    ))}
                  </Section>
                )}
              </>
            )
          }}
        </ReadGate>
      </ScreenBody>
    </Screen>
  )
}
