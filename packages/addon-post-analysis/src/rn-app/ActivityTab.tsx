/**
 * ActivityTab — the Notifications app's Activity section (planning#1198): ONE vertical timeline, the camera
 * timeline's own core (`Timeline`, `merge: true`: close entries fold into one cluster card whose members page
 * through `renderThumb` / `captionFor`). An entry is a notification dispatch and its thumbnails are its files; a
 * dispatch with no file is a bell card. A tap opens the entry (`ActivityEntrySheet`). It shows the CALLER's
 * own notifications only, never anyone else's. Today is read per day (`use-activity-reads`, joined by
 * `activity-model`); the Timeline pages older days itself through `loadDay` (one bounded read per day). A
 * source that failed says so and is never drawn as "nothing".
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import {
  KIT_WIDE_BREAKPOINT,
  KitScreenScroll,
  SegmentedTabs,
  Timeline,
  useCapClient,
  type TimelineItem,
} from '@dominevo/viewer-kit'
import { callNcAction } from './nc-api.js'
import { errorText, NcHistoryAnswerSchema } from './nc-model.js'
import { targetNameOf } from './nc-model.js'
import type { NcCamera, NcTargetInstance } from './nc-model.js'
import type { NcData } from './nc-api.js'
import { ActionButton, Chip, Muted, ReadWarning, SectionRoot } from './NcUi.js'
import {
  ActivityDetailPane,
  ActivityEntrySheet,
  ActivityPaneHint,
  fileKindText,
  type ActivityEntryNames,
} from './ActivityEntrySheet.js'
import { ActivityList } from './ActivityList.js'
import { shouldLoadPrevious, type ActivityViewMode } from './activity-detail-model.js'
import { useActivityPrefs } from './use-activity-prefs.js'
import { ActivityFilters, type ActivityFilterOptions } from './ActivityFilters.js'
import { ActivityThumb } from './ActivityThumb.js'
import {
  activityDay,
  activityTopMs,
  activityFiltersActive,
  applyActivityFilters,
  joinActivity,
  loadActivityDay,
  NcActivityFilesAnswerSchema,
  withChecks,
  NO_ACTIVITY_FILTERS,
  toTimelineItem,
  type ActivityFilterState,
  type ActivityItem,
  type ActivitySource,
} from './activity-model.js'
import { HISTORY_KINDS } from './history-table.js'
import { useActivityReads } from './use-activity-reads.js'
import { useArtifactChecks } from './use-artifact-checks.js'
import { SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

/** The coarsest zoom of the kit's table (30-minute rows): a day is a few dozen rows, not 1,440. */
const COARSEST_ZOOM = 0
/** The camera timeline's rail width on a wide screen (the viewer's `TIMELINE_RAIL_WIDTH`). */
const TIMELINE_RAIL_WIDTH = 420

/** A host older than host API 9 has no wide breakpoint: the width at which the detail moves beside the list. */
const WIDE_FALLBACK = 900
/** The list loads at most this many days back by itself. */
const MAX_DAYS = 30
/** An empty list looks this many days back by itself before it leaves the rest to the button. */
const EMPTY_AUTOLOAD_DAYS = 7

const STATUS_ORDER = ['sent', 'replaced', 'pending', 'dead', 'gone'] as const

export function ActivityTab({
  notifiers,
  cameras,
  isAdmin,
  initialRuleId,
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  readonly cameras: NcData<readonly NcCamera[]>
  /** A confirmed administrator also gets the admin actions on an entry. */
  readonly isAdmin: boolean
  /** The rule the app was opened at (`section=history&rule=<id>`): the list starts filtered to it. */
  readonly initialRuleId?: string | null
}): React.JSX.Element {
  const t = useNcT()
  const client = useCapClient()
  const [days, setDays] = useState(1)
  const [now, setNow] = useState(() => Date.now())
  const [filters, setFilters] = useState<ActivityFilterState>(() =>
    initialRuleId === undefined || initialRuleId === null
      ? NO_ACTIVITY_FILTERS
      : { ...NO_ACTIVITY_FILTERS, ruleIds: [initialRuleId] },
  )
  const [openedId, setOpenedId] = useState<string | null>(null)
  const [listFiltersOpen, setListFiltersOpen] = useState(false)
  const prefs = useActivityPrefs()
  const wide =
    useWindowDimensions().width >=
    (typeof KIT_WIDE_BREAKPOINT === 'number' ? KIT_WIDE_BREAKPOINT : WIDE_FALLBACK)
  const state = useActivityReads(days, now)
  const reload = state.reload
  const refresh = useCallback((): void => {
    setNow(Date.now())
    reload()
  }, [reload])

  const view = useMemo(() => joinActivity(state.reads, 'mine'), [state.reads])
  // Entries the Timeline paged in (`loadDay`): the card they make is drawn and opened from here.
  const paged = useRef(new Map<string, ActivityItem>())
  const byId = useMemo(() => new Map(view.items.map((i) => [i.id, i])), [view.items])
  const itemOf = (id: string): ActivityItem | undefined => byId.get(id) ?? paged.current.get(id)

  const cameraName = useCallback(
    (id: number): string =>
      cameras.data === undefined
        ? String(id)
        : (cameras.data.find((c) => c.id === id)?.name ?? t('app.activity.removedCamera')),
    [cameras.data, t],
  )
  const targetName = useCallback(
    (id: string): string => targetNameOf(id, notifiers.data ?? [], t('app.history.removedDevice')),
    [notifiers.data, t],
  )
  const shown = useMemo(
    () =>
      applyActivityFilters(view.items, filters, (i) =>
        i.targetId === undefined ? [] : [targetName(i.targetId)],
      ),
    [view.items, filters, targetName],
  )
  const titleOf = useCallback(
    (item: ActivityItem): string => {
      if (item.title !== null) return item.title
      const first = item.files[0]
      if (first !== undefined) return fileKindText(first, t)
      return t('app.activity.exportCaption')
    },
    [t],
  )

  const timelineItems = useMemo(
    (): readonly TimelineItem[] => shown.map((i) => toTimelineItem(i, titleOf(i))),
    [shown, titleOf],
  )
  // One bounded, caller-scoped read per older day. Its identity restarts the kit's paging, so it changes only
  // with what changes the answer: the filters (applied here, the kit merges what it gets) and the names.
  const loadDay = useCallback(
    async (dayStartMs: number): Promise<readonly TimelineItem[]> => {
      const items = await loadActivityDay(
        {
          history: (input) => callNcAction(client, 'nc.listHistory', input, NcHistoryAnswerSchema),
          files: (input) =>
            callNcAction(client, 'nc.listArtifacts', input, NcActivityFilesAnswerSchema),
        },
        {
          history: (raw) => NcHistoryAnswerSchema.parse(raw),
          files: (raw) => NcActivityFilesAnswerSchema.parse(raw),
        },
        dayStartMs,
      )
      const kept = applyActivityFilters(items, filters, (i) =>
        i.targetId === undefined ? [] : [targetName(i.targetId)],
      )
      for (const i of kept) paged.current.set(i.id, i)
      return kept.map((i) => toTimelineItem(i, titleOf(i)))
    },
    [client, filters, targetName, titleOf],
  )
  const onLoadDayError = useCallback((dayStartMs: number, error: unknown): void => {
    console.warn(
      `[nc] activity day ${new Date(dayStartMs).toISOString()} could not be loaded: ${errorText(error)}`,
    )
  }, [])
  // Props a host older than host API 12 does not have: the kit types do not name them yet and that host
  // ignores them, so the bundle keeps its lower `hostApi` and an old viewer still loads the app.
  const paging = { loadDay, onLoadDayError }

  const window = useMemo(
    () => ({ fromMs: activityDay(now, days - 1).fromMs, toMs: activityTopMs(shown, now) }),
    [now, days, shown],
  )

  const options = useMemo((): ActivityFilterOptions => {
    const rules = new Map<string, string>()
    const targets = new Set<string>(notifiers.data?.map((n) => n.id) ?? [])
    const devices = new Set<number>(cameras.data?.map((c) => c.id) ?? [])
    const kinds = new Set<string>()
    const statuses = new Set<string>()
    for (const i of view.items) {
      if (i.ruleId !== undefined) rules.set(i.ruleId, i.ruleName ?? i.ruleId)
      if (i.targetId !== undefined) targets.add(i.targetId)
      if (i.deviceId > 0) devices.add(i.deviceId)
      kinds.add(i.kind)
      statuses.add(i.status)
    }
    return {
      kinds: [...HISTORY_KINDS, 'export', 'file']
        .filter((k) => kinds.has(k))
        .map((value) => ({
          value,
          label:
            value === 'export' || value === 'file'
              ? t(`app.activity.kind.${value}`)
              : t(`app.history.recordKind.${value}`),
        })),
      rules: [...rules].map(([value, label]) => ({ value, label })),
      targets: [...targets].map((value) => ({ value, label: targetName(value) })),
      cameras: [...devices].map((id) => ({ value: String(id), label: cameraName(id) })),
      statuses: STATUS_ORDER.filter((s) => statuses.has(s)).map((value) => ({
        value,
        label: t(`app.activity.status.${value}`),
      })),
    }
  }, [view.items, notifiers.data, cameras.data, t, targetName, cameraName])

  // Only the entry that is open confirms its files outside the loaded windows (at most four reads at a time).
  const openedBase = openedId === null ? undefined : itemOf(openedId)
  const confirmation = useArtifactChecks(openedBase?.outside ?? [])
  const opened = useMemo(
    () => (openedBase === undefined ? undefined : withChecks(openedBase, confirmation.checks)),
    [openedBase, confirmation.checks],
  )
  const names = (item: ActivityItem): ActivityEntryNames => {
    const group = item.entry?.groupPost?.groupName
    return {
      camera: group ?? cameraName(item.deviceId),
      cameraLabelKey:
        group === undefined ? 'app.activity.detail.camera' : 'app.activity.detail.group',
      target: item.targetId === undefined ? undefined : targetName(item.targetId),
      title: titleOf(item),
    }
  }

  const sourceName = (source: ActivitySource): string => t(`app.activity.source.${source}`)
  const failure = view.failed.length === 0 ? null : view.failed
  const loading = view.pending.length > 0 && view.items.length === 0 && failure === null
  const overlay =
    shown.length > 0 ? undefined : loading ? (
      <Muted text={t('app.activity.loading')} />
    ) : failure !== null && view.items.length === 0 ? null : view.empty ? (
      <Muted text={t('app.activity.none')} />
    ) : view.items.length > 0 ? (
      <Muted text={t('app.activity.noMatch')} />
    ) : undefined

  const loadPrevious = useCallback((): void => {
    if (
      shouldLoadPrevious({
        endReached: true,
        pending: view.pending.length > 0,
        failed: failure !== null,
        days,
        maxDays: MAX_DAYS,
      })
    ) {
      setDays((d) => d + 1)
    }
  }, [view.pending.length, failure, days])

  // An empty list has no end to scroll to: while a mode that is a list shows nothing, it asks for the
  // previous day itself (a few days, then the button).
  const listEmpty = prefs.mode === 'list' && shown.length === 0
  useEffect(() => {
    if (
      listEmpty &&
      shouldLoadPrevious({
        endReached: true,
        pending: view.pending.length > 0,
        failed: failure !== null,
        days,
        maxDays: EMPTY_AUTOLOAD_DAYS,
      })
    ) {
      setDays((d) => d + 1)
    }
  }, [listEmpty, view.pending.length, failure, days])

  const filtersPanel = (close: () => void): React.JSX.Element => (
    <ActivityFilters state={filters} options={options} onChange={setFilters} onClose={close} />
  )

  const footer = (
    <>
      {view.partial ? (
        <View style={styles.note}>
          <Muted text={t('app.activity.partial')} />
        </View>
      ) : null}
      <View style={styles.more}>
        <ActionButton
          label={t('app.activity.earlier')}
          icon="chevron-down"
          disabled={view.pending.length > 0}
          onPress={() => setDays((d) => d + 1)}
        />
      </View>
    </>
  )

  const timeline = (
    <View style={styles.fill}>
      <View style={styles.axis}>
        <Timeline
          items={timelineItems}
          window={window}
          merge
          flat
          zoomIndex={COARSEST_ZOOM}
          renderThumb={({ item, width, height }) => {
            const entry = itemOf(item.id)
            return entry === undefined ? (
              <View />
            ) : (
              <ActivityThumb item={entry} width={width} height={height} />
            )
          }}
          captionFor={(item) => item.caption ?? item.kind}
          onItemPress={(item) => setOpenedId(item.id)}
          filters={{
            label: t('app.activity.filters'),
            active: activityFiltersActive(filters),
            render: filtersPanel,
          }}
          {...paging}
          {...(overlay === undefined ? {} : { overlay })}
        />
      </View>
      {footer}
    </View>
  )

  const list = listFiltersOpen ? (
    <View style={styles.fill}>{filtersPanel(() => setListFiltersOpen(false))}</View>
  ) : (
    <View style={styles.fill}>
      <View style={styles.listBar}>
        <Chip
          label={t('app.activity.filters')}
          selected={activityFiltersActive(filters)}
          onPress={() => setListFiltersOpen(true)}
        />
        <Chip
          label={t(prefs.previews ? 'app.activity.previewsHide' : 'app.activity.previewsShow')}
          selected={prefs.previews}
          onPress={() => prefs.setPreviews(!prefs.previews)}
        />
      </View>
      {shown.length === 0 && overlay !== undefined ? (
        <>
          <View style={styles.listEmpty}>{overlay}</View>
          {footer}
        </>
      ) : (
        <ActivityList
          items={shown}
          titleOf={titleOf}
          selectedId={openedId}
          previews={prefs.previews}
          onSelect={(item) => setOpenedId(item.id)}
          onEnd={loadPrevious}
          footer={footer}
        />
      )}
    </View>
  )

  const left = (
    <View style={wide ? styles.leftColumn : styles.fill}>
      <SegmentedTabs<ActivityViewMode>
        testID="nc-activity-view"
        options={[
          { id: 'timeline', label: t('app.activity.view.timeline') },
          { id: 'list', label: t('app.activity.view.list') },
        ]}
        value={prefs.mode}
        onChange={prefs.setMode}
      />
      {prefs.mode === 'timeline' ? timeline : list}
    </View>
  )

  return (
    <SectionRoot title={t('app.sections.activity')} scroll={false}>
      <View style={styles.fill}>
        {failure === null ? null : (
          <View style={styles.warning}>
            {failure.map((f) => (
              <ReadWarning
                key={`${f.source}:${f.error}`}
                title={t('app.activity.loadFailed', { what: sourceName(f.source) })}
                message={f.error}
                onRetry={refresh}
              />
            ))}
          </View>
        )}
        <View style={wide ? styles.split : styles.fill}>
          {left}
          {wide ? (
            <View style={styles.rightPane}>
              {opened === undefined ? (
                <ActivityPaneHint />
              ) : (
                <KitScreenScroll key={opened.id}>
                  <ActivityDetailPane
                    item={opened}
                    names={names(opened)}
                    isAdmin={isAdmin}
                    onChanged={refresh}
                    onFileRemoved={confirmation.forget}
                    onRecheck={confirmation.retry}
                    onClose={() => setOpenedId(null)}
                  />
                </KitScreenScroll>
              )}
            </View>
          ) : null}
        </View>
      </View>
      {wide || opened === undefined ? null : (
        <ActivityEntrySheet
          item={opened}
          names={names(opened)}
          isAdmin={isAdmin}
          onClose={() => setOpenedId(null)}
          onChanged={refresh}
          onFileRemoved={confirmation.forget}
          onRecheck={confirmation.retry}
        />
      )}
    </SectionRoot>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  split: { flex: 1, minHeight: 0, flexDirection: 'row' },
  // On a wide screen the list or timeline is the camera timeline's own rail width (the kit sizes a card as a
  // fraction of its container), pinned left, and the entry's detail takes the rest.
  leftColumn: { width: TIMELINE_RAIL_WIDTH, minHeight: 0 },
  rightPane: { flex: 1, minHeight: 0 },
  // The list's own gutter: a Timeline card and a List row are the same width.
  axis: { flex: 1, minHeight: 0, paddingHorizontal: SPACING.md },
  listBar: { flexDirection: 'row', gap: SPACING.md, padding: SPACING.md },
  listEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  warning: { padding: SPACING.xl, gap: SPACING.md },
  note: { paddingHorizontal: SPACING.xl, paddingBottom: SPACING.md },
  more: { padding: SPACING.xl },
})
