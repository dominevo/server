/**
 * ActivityTab — the Notifications app's Activity section (planning#1198): ONE vertical timeline, the camera
 * timeline's own core (`Timeline`, `merge: false`). One card is one entry (a notification dispatch or a
 * recording export) and its thumbnails are its files; a dispatch with no file is a bell card. A tap opens the
 * entry (`ActivityEntrySheet`). The data is read per day (`use-activity-reads`, joined by `activity-model`);
 * the previous day is loaded on request. A source that failed says so and is never drawn as "nothing". An
 * administrator also gets the Mine / Everyone scope, like the History list this replaces on a host that has
 * the timeline.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native'
import { KIT_WIDE_BREAKPOINT, SegmentedTabs, Timeline, type TimelineItem } from '@dominevo/viewer-kit'
import { targetNameOf } from './nc-bucket-targets.js'
import type { NcCamera, NcTargetInstance } from './nc-model.js'
import type { NcData } from './nc-api.js'
import { BottomInsetSpacer } from './bottom-inset.js'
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
  NO_ACTIVITY_FILTERS,
  toTimelineItem,
  type ActivityFilterState,
  type ActivityItem,
  type ActivitySource,
} from './activity-model.js'
import { HISTORY_KINDS } from './history-table.js'
import { useActivityReads } from './use-activity-reads.js'
import { SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

type ActivityScope = 'mine' | 'everyone'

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

const STATUS_ORDER = ['sent', 'pending', 'dead', 'gone'] as const

export function ActivityTab({
  notifiers,
  bucketNames,
  cameras,
  isAdmin,
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  readonly bucketNames: ReadonlyMap<string, string>
  readonly cameras: NcData<readonly NcCamera[]>
  /** A confirmed administrator also gets the Mine / Everyone scope and the recording exports. */
  readonly isAdmin: boolean
}): React.JSX.Element {
  const t = useNcT()
  const [scope, setScope] = useState<ActivityScope>('mine')
  const everyone = isAdmin && scope === 'everyone'
  const [days, setDays] = useState(1)
  const [now, setNow] = useState(() => Date.now())
  const [filters, setFilters] = useState<ActivityFilterState>(NO_ACTIVITY_FILTERS)
  const [openedId, setOpenedId] = useState<string | null>(null)
  const [listFiltersOpen, setListFiltersOpen] = useState(false)
  const prefs = useActivityPrefs()
  const wide = useWindowDimensions().width >= (typeof KIT_WIDE_BREAKPOINT === 'number' ? KIT_WIDE_BREAKPOINT : WIDE_FALLBACK)
  const state = useActivityReads(everyone, days, now)
  const reload = state.reload
  const refresh = useCallback((): void => {
    setNow(Date.now())
    reload()
  }, [reload])

  const view = useMemo(
    () => joinActivity(state.reads, everyone ? 'everyone' : 'mine'),
    [state.reads, everyone],
  )
  const byId = useMemo(() => new Map(view.items.map((i) => [i.id, i])), [view.items])

  const cameraName = useCallback(
    (id: number): string =>
      cameras.data === undefined
        ? String(id)
        : (cameras.data.find((c) => c.id === id)?.name ?? t('app.activity.removedCamera')),
    [cameras.data, t],
  )
  const targetName = useCallback(
    (id: string): string =>
      targetNameOf(id, notifiers.data ?? [], bucketNames, t('app.history.removedDevice')),
    [notifiers.data, bucketNames, t],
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

  const opened = openedId === null ? undefined : byId.get(openedId)
  const names = (item: ActivityItem): ActivityEntryNames => {
    const bucket = item.entry?.bucketPost?.bucketName
    return {
      camera: bucket ?? cameraName(item.deviceId),
      cameraLabelKey: bucket === undefined ? 'app.activity.detail.camera' : 'app.activity.detail.bucket',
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
          merge={false}
          flat
          zoomIndex={COARSEST_ZOOM}
          renderThumb={({ item, width, height }) => {
            const entry = byId.get(item.id)
            return entry === undefined ? <View /> : <ActivityThumb item={entry} width={width} height={height} />
          }}
          captionFor={(item) => item.caption ?? item.kind}
          onItemPress={(item) => setOpenedId(item.id)}
          filters={{
            label: t('app.activity.filters'),
            active: activityFiltersActive(filters),
            render: filtersPanel,
          }}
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
        {isAdmin ? (
          <SegmentedTabs<ActivityScope>
            testID="nc-activity-scope"
            options={[
              { id: 'mine', label: t('app.history.scopeMine') },
              { id: 'everyone', label: t('app.history.scopeEveryone') },
            ]}
            value={scope}
            onChange={(next) => {
              setScope(next)
              setDays(1)
            }}
          />
        ) : null}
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
                <ScrollView key={opened.id}>
                  <ActivityDetailPane
                    item={opened}
                    names={names(opened)}
                    isAdmin={isAdmin}
                    onChanged={refresh}
                    onClose={() => setOpenedId(null)}
                  />
                </ScrollView>
              )}
            </View>
          ) : null}
        </View>
        <BottomInsetSpacer />
      </View>
      {wide || opened === undefined ? null : (
        <ActivityEntrySheet
          item={opened}
          names={names(opened)}
          isAdmin={isAdmin}
          onClose={() => setOpenedId(null)}
          onChanged={refresh}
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
  axis: { flex: 1, minHeight: 0 },
  listBar: { flexDirection: 'row', gap: SPACING.md, padding: SPACING.md },
  listEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  warning: { padding: SPACING.xl, gap: SPACING.md },
  note: { paddingHorizontal: SPACING.xl, paddingBottom: SPACING.md },
  more: { padding: SPACING.xl },
})
