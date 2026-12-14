/**
 * LogsTab — the hub's log as `logs.query` answers it, newest page only: a level, an addon and a device
 * id narrow the read on the hub, and live refresh asks again on an interval. The tab shows the page it
 * was given and names the source that answered; it keeps no line from an earlier answer.
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  EmptyState,
  LogView,
  SearchField,
  Section,
  SelectRow,
  ToggleRow,
  type SelectOption,
} from '@dominevo/viewer-kit'
import type { AdminRead } from '../shared/admin-read.js'
import {
  BlockSkeleton,
  Note,
  ReadError,
  Screen,
  glyphIcon,
  useRefreshAction,
} from '../shared/AdminUi.js'
import { SCREEN_GUTTER, SPACING } from '../shared/admin-tokens.js'
import { known } from '../shared/read-model.js'
import { useAdminT } from '../shared/use-admin-t.js'
import {
  INITIAL_LOG_FILTERS,
  isRingSource,
  logLinesOf,
  logQueryInput,
  type LogFilters,
} from './logs-model.js'
import { LOG_FOLLOW_INTERVAL_MS, useLogPage } from './system-api.js'
import type { InstalledAddon, LogPage } from './system-schemas.js'
import { BAR_GLYPH, GLYPH } from '../shared/glyphs.js'

const AddonGlyph = glyphIcon(GLYPH.logSource)
const FollowGlyph = glyphIcon(GLYPH.logFollow)

/** The select's value for "every addon" (an addon id is never empty). */
const ALL_ADDONS = ''
const MS_PER_SECOND = 1_000

export interface LogsTabProps {
  /** The section's tab strip, drawn under the toolbar. */
  readonly tabs: React.ReactNode
  /** The installed addons, for the addon filter; the filter offers what is known. */
  readonly addons: AdminRead<readonly InstalledAddon[]>
}

function LogPageView({
  page,
  filters,
  onLevel,
}: {
  readonly page: LogPage
  readonly filters: LogFilters
  readonly onLevel: (level: LogFilters['level']) => void
}): React.JSX.Element {
  const t = useAdminT()
  const lines = logLinesOf(page)
  return (
    <>
      <Note>
        {t(isRingSource(page.source) ? 'system.logs.sourceRing' : 'system.logs.source', {
          source: page.source,
          count: lines.length,
        })}
      </Note>
      <View style={styles.fill}>
        <LogView
          lines={lines}
          level={filters.level}
          onLevelChange={onLevel}
          empty={
            <EmptyState
              icon={BAR_GLYPH.logs}
              title={t('system.logs.emptyTitle')}
              body={t('system.logs.emptyBody')}
            />
          }
        />
      </View>
    </>
  )
}

export function LogsTab({ tabs, addons }: LogsTabProps): React.JSX.Element {
  const t = useAdminT()
  const [filters, setFilters] = useState<LogFilters>(INITIAL_LOG_FILTERS)
  const [follow, setFollow] = useState(true)
  const input = logQueryInput(filters)
  const read = useLogPage(input, follow)
  const refresh = useRefreshAction(read.reload)
  const installed = known(addons.state) ?? []
  const addonOptions: readonly SelectOption<string>[] = [
    { value: ALL_ADDONS, label: t('system.logs.allAddons') },
    ...installed.map((addon) => ({ value: addon.id, label: addon.name })),
  ]
  const { state } = read

  return (
    <Screen title={t('system.title')} actions={[refresh]}>
      {tabs}
      <View style={styles.body}>
        <Section
          title={t('system.logs.filters')}
          collapsible
          defaultCollapsed
          titleValue={
            installed.find((addon) => addon.id === filters.addonId)?.name ??
            t('system.logs.allAddons')
          }
        >
          <SelectRow
            icon={AddonGlyph}
            label={t('system.logs.addon')}
            options={addonOptions}
            value={filters.addonId ?? ALL_ADDONS}
            onChange={(value) =>
              setFilters({
                ...filters,
                addonId: value === ALL_ADDONS ? null : value,
              })
            }
          />
          <ToggleRow
            icon={FollowGlyph}
            label={t('system.logs.live')}
            description={t('system.logs.liveHelp', {
              seconds: LOG_FOLLOW_INTERVAL_MS / MS_PER_SECOND,
            })}
            value={follow}
            onValueChange={setFollow}
            last
          />
        </Section>
        <SearchField
          value={filters.deviceText}
          onChange={(deviceText) => setFilters({ ...filters, deviceText })}
          placeholder={t('system.logs.device')}
        />
        {input === null ? (
          <EmptyState
            icon={BAR_GLYPH.search}
            title={t('system.logs.deviceInvalidTitle')}
            body={t('system.logs.deviceInvalidBody')}
          />
        ) : state.status === 'pending' ? (
          <BlockSkeleton count={3} />
        ) : state.status === 'error' ? (
          <ReadError state={state} onRetry={read.reload} />
        ) : (
          <LogPageView
            page={state.data}
            filters={filters}
            onLevel={(level) => setFilters({ ...filters, level })}
          />
        )}
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  // The log view scrolls itself, so this body does not.
  body: {
    flex: 1,
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.md,
    gap: SPACING.md,
  },
  fill: { flex: 1 },
})
