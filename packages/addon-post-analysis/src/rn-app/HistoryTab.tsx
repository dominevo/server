/**
 * HistoryTab — the deliveries that reached the person's own devices as ONE table: the kit's `DataList` over a
 * headless definition (`history-table.ts`) with search and Kind / Rule / Device / Camera / Status / When
 * filters, header sort, newest first (a shared millisecond is broken by the id, as the hub orders it). The hub
 * pages the history with a cursor: "Older" loads the next page. The filter chips are request parameters,
 * every selected value of each: a change reloads the first page with them, so a filter reaches the whole
 * history, not the pages held; the search stays local over the held rows. A page the hub cut (its scan
 * bound) says so and offers "Continue searching" from the point the hub names; it never reads as "nothing". The filter options are what the app knows, not the loaded rows. A row
 * opens its detail (the text sent, the rule, the device, the failure). `nc.listHistory` serves only rows
 * addressed to a notifier the caller owns; nothing here filters for ownership, the hub does.
 */
import { targetNameOf } from './nc-model.js'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import {
  DataList,
  DataListRow,
  SegmentedTabs,
  useAuthHeaders,
  useCapClient,
  useHubUrl,
  useKitLanguage,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { useDataTable, type TableFilterSelection } from '@dominevo/ui-library/headless'
import {
  errorText,
  historyTone,
  NcHistoryAnswerSchema,
  NcRulesAnswerSchema,
  type NcCamera,
  type NcHistoryEntry,
  type NcTargetInstance,
} from './nc-model.js'
import { callNcAction, useNcAction, useNcRead, type NcData } from './nc-api.js'
import { ActionButton, CardRow, Muted, Primary, SectionRoot } from './NcUi.js'
import {
  applyHistoryPage,
  historyRequest,
  historySelectionKey,
  selectionOfFilters,
} from './history-paging.js'
import { artifactThumbPath, NcGetArtifactAnswerSchema } from './nc-artifact-thumb.js'
import { SheetFrame } from './SheetFrame.js'
import {
  buildHistoryRows,
  buildHistoryTable,
  historyRowLine,
  HISTORY_FILTER_CAMERA,
  HISTORY_FILTER_KIND,
  HISTORY_FILTER_RULE,
  HISTORY_FILTER_STATUS,
  HISTORY_FILTER_TARGET,
  HISTORY_FILTER_WHEN,
  type HistoryRow,
  type HistoryTableLabels,
} from './history-table.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import type { Translate } from './i18n/index.js'
import { useNcT } from './use-nc-t.js'
import { useNow } from './use-now.js'

export type HistoryScope = 'mine' | 'everyone'

const TICK_MS = 60_000
const NO_INPUT = {}

export function HistoryTab({
  notifiers,
  cameras,
  isAdmin,
  title,
  initialScope = 'mine',
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  readonly cameras: NcData<readonly NcCamera[]>
  /** A confirmed administrator also gets the Mine / Everyone scope. */
  readonly isAdmin: boolean
  /** The screen's title; the History tab's own when absent. */
  readonly title?: string
  /** The admin's activity page opens on everyone's deliveries. */
  readonly initialScope?: HistoryScope
}): React.JSX.Element {
  const t = useNcT()
  const [scope, setScope] = useState<HistoryScope>(initialScope)
  const everyone = isAdmin && scope === 'everyone'
  const language = useKitLanguage().resolved
  const client = useCapClient()
  const now = useNow(TICK_MS)
  const [entries, setEntries] = useState<readonly NcHistoryEntry[] | undefined>(undefined)
  const [more, setMore] = useState(false)
  const [cut, setCut] = useState(false)
  const [resumeUntil, setResumeUntil] = useState<number | undefined>(undefined)
  // The `now` the age window is measured from: pinned when page 1 of a selection is asked, so the pages
  // behind it share one window instead of sliding with the clock.
  const pinnedNow = useRef(Date.now())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [opened, setOpened] = useState<HistoryRow | null>(null)

  const asked = useRef(0)
  /** One page: the first (`held` undefined, the filters replace what is held) or the one behind `held`. */
  const load = useCallback(
    async (
      held: readonly NcHistoryEntry[] | undefined,
      selection: TableFilterSelection,
      resume?: number,
    ): Promise<void> => {
      const ticket = ++asked.current
      if (held === undefined) pinnedNow.current = Date.now()
      setBusy(true)
      try {
        const answer = await callNcAction(
          client,
          'nc.listHistory',
          historyRequest(held, selection, pinnedNow.current, resume, everyone),
          NcHistoryAnswerSchema,
        )
        // An answer to a question the person has since changed is not shown.
        if (asked.current !== ticket) return
        const page = applyHistoryPage(held, answer)
        setEntries(page.entries)
        setMore(page.more)
        setCut(page.cut)
        setResumeUntil(page.resumeUntil)
        setError(null)
      } catch (err) {
        if (asked.current !== ticket) return
        setError(errorText(err))
      } finally {
        if (asked.current === ticket) setBusy(false)
      }
    },
    [client, everyone],
  )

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
  const rules = useNcAction('nc.listRules', NO_INPUT, NcRulesAnswerSchema)
  const filterOptions = useMemo(
    () => ({
      ...(rules.data !== undefined ? { rules: rules.data.rules.map((r) => r.id) } : {}),
      ...(notifiers.data !== undefined ? { targets: notifiers.data.map((n) => n.id) } : {}),
      ...(cameras.data !== undefined ? { cameras: cameras.data.map((c) => String(c.id)) } : {}),
    }),
    [rules.data, notifiers.data, cameras.data],
  )
  const definition = useMemo(
    () => buildHistoryTable(labels, filterOptions),
    [labels, filterOptions],
  )
  const table = useDataTable(definition, rows)
  // The chips are request parameters: a change reloads the first page with them, over the whole history.
  const selection = selectionOfFilters(table.filters)
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  const selectionKey = historySelectionKey(selection)
  // A new scope changes `load`, so the first page is asked again with it.
  useEffect(() => {
    void load(undefined, selectionRef.current)
  }, [load, selectionKey])
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )

  const targetName = (id: string): string =>
    targetNameOf(id, notifiers.data ?? [], t('app.history.removedDevice'))
  const cameraName = (id: number): string =>
    cameras.data?.find((c) => c.id === id)?.name ?? String(id)
  const optionLabel = (filterId: string, value: string): string | undefined => {
    switch (filterId) {
      case HISTORY_FILTER_KIND:
        return t(`app.history.recordKind.${value}`)
      case HISTORY_FILTER_RULE:
        return (
          rules.data?.rules.find((r) => r.id === value)?.name ??
          rows.find((r) => r.ruleId === value)?.ruleName
        )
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
  const reload = (): void => void load(undefined, selection)

  return (
    <SectionRoot title={title ?? t('app.sections.history')} scroll={false}>
      <View style={styles.fill}>
        {isAdmin ? (
          <SegmentedTabs<HistoryScope>
            testID="nc-history-scope"
            options={[
              { id: 'mine', label: t('app.history.scopeMine') },
              { id: 'everyone', label: t('app.history.scopeEveryone') },
            ]}
            value={scope}
            onChange={setScope}
          />
        ) : null}
        <DataList
          table={table}
          sortColumns={sortColumns}
          keyExtractor={(row: HistoryRow) => row.key}
          defaultOrder={(row: HistoryRow) => row.title}
          searchPlaceholder={t('app.history.search')}
          optionLabel={optionLabel}
          emptyText={t('app.history.noMatch')}
          state={loading ? 'loading' : error !== null && entries === undefined ? 'error' : 'ready'}
          error={{
            message: `${t('app.history.loadFailed')}\n${error ?? ''}`,
            onRetry: reload,
          }}
          empty={{ icon: 'bell', title: cut ? t('app.history.cutEmpty') : t('app.history.none') }}
          onRowPress={setOpened}
          renderRow={(row: HistoryRow, fold) => (
            <HistoryListRow
              row={row}
              detail={fold.detail}
              statusLabel={statusText(t, row)}
              onOpen={setOpened}
            />
          )}
        />
        {error !== null && entries !== undefined ? <Muted text={error} /> : null}
        {cut && entries !== undefined ? <Muted text={t('app.history.cut')} /> : null}
        {more && entries !== undefined ? (
          <View style={styles.more}>
            <ActionButton
              label={cut ? t('app.history.cutContinue') : t('app.history.more')}
              disabled={busy}
              onPress={() => void load(entries, selection, resumeUntil)}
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
          {opened.groupName === undefined ? (
            <DetailRow
              label={t('app.history.filterBy.camera')}
              value={cameraName(opened.deviceId)}
            />
          ) : (
            <DetailRow label={t('app.history.detail.group')} value={opened.groupName} />
          )}
          <DetailRow
            label={t('app.history.filterBy.kind')}
            value={t(`app.history.recordKind.${opened.recordKind}`)}
          />
          <DetailRow label={t('app.history.col.status')} value={statusText(t, opened)} />
          {opened.error === undefined ? null : <Muted text={opened.error} />}
          {isAdmin && opened.payload !== undefined ? (
            <PayloadView payload={opened.payload} />
          ) : null}
        </SheetFrame>
      )}
    </SectionRoot>
  )
}

/** The row's status as the person reads it: a replaced delivery says by which rule. */
function statusText(t: Translate, row: HistoryRow): string {
  return row.replacedByRule === undefined
    ? t(`app.history.status.${row.status}`)
    : t('app.history.replacedBy', { rule: row.replacedByRule })
}

/**
 * One row: the delivery's still when it carried an artifact (read over `nc.getArtifact`, drawn with the hub
 * address and credential of the host), else the bell. A missing record, a video without a poster or an image
 * that fails to load falls back to the bell, never to a broken-image glyph.
 */
function HistoryListRow({
  row,
  detail,
  statusLabel,
  onOpen,
}: {
  readonly row: HistoryRow
  readonly detail: string
  readonly statusLabel: string
  readonly onOpen: (row: HistoryRow) => void
}): React.JSX.Element {
  const client = useCapClient()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const artifact = useNcRead(
    row.artifactId === undefined ? null : `artifact:${row.artifactId}`,
    () =>
      callNcAction(
        client,
        'nc.getArtifact',
        { artifactId: row.artifactId },
        NcGetArtifactAnswerSchema,
      ),
  )
  const path = artifactThumbPath(artifact.data?.artifact ?? null)
  const uri = path === null ? undefined : hubUrl(path)
  const headers = uri === undefined ? undefined : authHeaders(uri)
  return (
    <DataListRow
      title={row.title}
      titleLines={2}
      subtitle={historyRowLine(row, detail)}
      thumbnail={{
        glyph: 'bell',
        ...(uri === undefined ? {} : { uri }),
        ...(headers === undefined ? {} : { headers }),
      }}
      status={historyTone(row.status)}
      onPress={() => onOpen(row)}
      badges={[
        { label: statusLabel, tone: historyTone(row.status) },
        ...(row.error === undefined ? [] : [{ label: row.error, tone: 'danger' as const }]),
      ]}
    />
  )
}

/** The payload of a system event as it was sent, shown on request (an administrator's detail). */
function PayloadView({ payload }: { readonly payload: string }): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const [shown, setShown] = useState(false)
  return (
    <View style={styles.payload}>
      <ActionButton
        label={shown ? t('app.activity.payload.hide') : t('app.activity.payload.show')}
        icon={shown ? 'eye-off' : 'eye'}
        onPress={() => setShown((v) => !v)}
      />
      {shown ? (
        <View style={[styles.payloadBox, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.payloadText, { color: colors.foreground }]} selectable testID="nc-history-payload">
            {payload}
          </Text>
        </View>
      ) : null}
    </View>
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
  payload: { gap: SPACING.md },
  payloadBox: { borderWidth: 1, borderRadius: RADIUS.md, padding: SPACING.md },
  payloadText: { fontSize: TYPOGRAPHY.size.sm },
})
