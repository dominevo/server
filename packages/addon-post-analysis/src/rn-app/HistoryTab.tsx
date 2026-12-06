/**
 * HistoryTab — the deliveries that reached the person's own devices as ONE table: the kit's `DataList` over a
 * headless definition (`history-table.ts`) with search and Kind / Rule / Device / Camera / Status / When
 * filters, header sort, newest first (a shared millisecond is broken by the id, as the hub orders it). The hub
 * pages the history with a cursor: "Older" loads the next page, and the filters narrow the pages held. A row
 * opens its detail (the text sent, the rule, the device, the failure). `nc.listHistory` serves only rows
 * addressed to a notifier the caller owns; nothing here filters for ownership, the hub does.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { DataList, DataListRow, useCapClient, useKitLanguage } from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import {
  appendHistory,
  errorText,
  historyHasMore,
  historyTone,
  HISTORY_PAGE_SIZE,
  NcHistoryAnswerSchema,
  nextHistoryCursor,
  type NcCamera,
  type NcHistoryCursor,
  type NcHistoryEntry,
  type NcTargetInstance,
} from './nc-model.js'
import { callNcAction, type NcData } from './nc-api.js'
import { ActionButton, CardRow, Muted, Primary, SectionRoot } from './NcUi.js'
import { SheetFrame } from './SheetFrame.js'
import {
  buildHistoryRows,
  buildHistoryTable,
  HISTORY_FILTER_CAMERA,
  HISTORY_FILTER_KIND,
  HISTORY_FILTER_RULE,
  HISTORY_FILTER_STATUS,
  HISTORY_FILTER_TARGET,
  HISTORY_FILTER_WHEN,
  type HistoryRow,
  type HistoryTableLabels,
} from './history-table.js'
import { SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'
import { useNow } from './use-now.js'

const TICK_MS = 60_000

export function HistoryTab({
  notifiers,
  cameras,
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  readonly cameras: NcData<readonly NcCamera[]>
}): React.JSX.Element {
  const t = useNcT()
  const language = useKitLanguage().resolved
  const client = useCapClient()
  const now = useNow(TICK_MS)
  const [entries, setEntries] = useState<readonly NcHistoryEntry[] | undefined>(undefined)
  const [more, setMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [opened, setOpened] = useState<HistoryRow | null>(null)

  const load = useCallback(
    async (cursor: NcHistoryCursor | undefined): Promise<void> => {
      setBusy(true)
      try {
        const answer = await callNcAction(
          client,
          'nc.listHistory',
          { limit: HISTORY_PAGE_SIZE, ...(cursor !== undefined ? cursor : {}) },
          NcHistoryAnswerSchema,
        )
        setEntries((held) =>
          cursor === undefined ? answer.entries : appendHistory(held ?? [], answer.entries),
        )
        setMore(historyHasMore(answer.entries, answer.truncated === true))
        setError(null)
      } catch (err) {
        setError(errorText(err))
      } finally {
        setBusy(false)
      }
    },
    [client],
  )

  useEffect(() => {
    void load(undefined)
  }, [load])

  const rows = useMemo(() => buildHistoryRows(entries ?? [], now), [entries, now])
  const timeText = useCallback(
    (createdAt: number): string => new Date(createdAt).toLocaleString(language),
    [language],
  )
  const labels = useMemo(
    (): HistoryTableLabels => ({
      title: t('app.history.col.title'),
      time: t('app.history.col.time'),
      rule: t('app.history.col.rule'),
      status: t('app.history.col.status'),
      filterKind: t('app.history.filterBy.kind'),
      filterRule: t('app.history.filterBy.rule'),
      filterTarget: t('app.history.filterBy.target'),
      filterCamera: t('app.history.filterBy.camera'),
      filterStatus: t('app.history.filterBy.status'),
      filterWhen: t('app.history.filterBy.when'),
      statusName: (status) => t(`app.history.status.${status}`),
      timeText,
    }),
    [t, timeText],
  )
  const definition = useMemo(() => buildHistoryTable(labels), [labels])
  const table = useDataTable(definition, rows)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )

  const targetName = (id: string): string =>
    notifiers.data?.find((n) => n.id === id)?.name ?? t('app.history.removedDevice')
  const cameraName = (id: number): string =>
    cameras.data?.find((c) => c.id === id)?.name ?? String(id)
  const optionLabel = (filterId: string, value: string): string | undefined => {
    switch (filterId) {
      case HISTORY_FILTER_KIND:
        return t(`app.history.recordKind.${value}`)
      case HISTORY_FILTER_RULE:
        return rows.find((r) => r.ruleId === value)?.ruleName
      case HISTORY_FILTER_TARGET:
        return targetName(value)
      case HISTORY_FILTER_CAMERA:
        return cameraName(Number(value))
      case HISTORY_FILTER_STATUS:
        return t(`app.history.status.${value}`)
      case HISTORY_FILTER_WHEN:
        return t(`app.history.age.${value}`)
      default:
        return undefined
    }
  }

  const loading = entries === undefined && error === null
  const reload = (): void => void load(undefined)

  return (
    <SectionRoot title={t('app.sections.history')} scroll={false}>
      <View style={styles.fill}>
        <DataList
          table={table}
          sortColumns={sortColumns}
          keyExtractor={(row: HistoryRow) => row.key}
          defaultOrder={(row: HistoryRow) => row.title}
          searchPlaceholder={t('app.history.search')}
          optionLabel={optionLabel}
          emptyText={t('app.history.noMatch')}
          state={loading ? 'loading' : error !== null && entries === undefined ? 'error' : 'ready'}
          error={{ message: error ?? '', onRetry: reload }}
          empty={{ icon: 'bell', title: t('app.history.none') }}
          onRowPress={setOpened}
          renderRow={(row: HistoryRow, fold) => (
            <DataListRow
              title={row.title}
              titleLines={2}
              subtitle={fold.detail}
              thumbnail={{ glyph: 'bell' }}
              status={historyTone(row.status)}
              onPress={() => setOpened(row)}
              badges={[
                {
                  label: t(`app.history.status.${row.status}`),
                  tone: historyTone(row.status),
                },
                ...(row.error === undefined ? [] : [{ label: row.error, tone: 'danger' as const }]),
              ]}
            />
          )}
        />
        {error !== null && entries !== undefined ? <Muted text={error} /> : null}
        {more && entries !== undefined ? (
          <View style={styles.more}>
            <ActionButton
              label={t('app.history.more')}
              disabled={busy}
              onPress={() => void load(nextHistoryCursor(entries))}
            />
          </View>
        ) : null}
      </View>
      {opened === null ? null : (
        <SheetFrame
          title={opened.title}
          subtitle={timeText(opened.createdAt)}
          testID="nc-history-detail"
          onClose={() => setOpened(null)}
        >
          {opened.body === undefined ? null : (
            <CardRow first>
              <Primary text={opened.body} />
            </CardRow>
          )}
          <DetailRow label={t('app.history.col.rule')} value={opened.ruleName} />
          <DetailRow label={t('app.history.detail.device')} value={targetName(opened.targetId)} />
          <DetailRow label={t('app.history.filterBy.camera')} value={cameraName(opened.deviceId)} />
          <DetailRow
            label={t('app.history.filterBy.kind')}
            value={t(`app.history.recordKind.${opened.recordKind}`)}
          />
          <DetailRow
            label={t('app.history.col.status')}
            value={t(`app.history.status.${opened.status}`)}
          />
          {opened.error === undefined ? null : <Muted text={opened.error} />}
        </SheetFrame>
      )}
    </SectionRoot>
  )
}

function DetailRow({
  label,
  value,
}: {
  readonly label: string
  readonly value: string
}): React.JSX.Element {
  return (
    <CardRow first={false}>
      <View style={styles.detail}>
        <Muted text={label} />
        <Primary text={value} />
      </View>
    </CardRow>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  more: { padding: SPACING.xl },
  detail: { flex: 1, gap: SPACING.sm },
})
