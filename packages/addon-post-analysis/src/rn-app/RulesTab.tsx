/**
 * RulesTab — the Rules section: ONE table of every rule the caller may see, whichever kind it is (an event
 * rule, a timelapse, a digest). The table is the kit's `DataList` over a headless definition
 * (`rules-table.ts`): search, Kind / State / Target / Camera / Source (/ Owner for an admin) filters, header
 * sort, a stable order (a switch never moves its row). A row carries one instant control — the enable
 * switch, applied optimistically and put back with a notice when the hub refuses — and a `⋯` menu with
 * Duplicate and Delete (Delete confirms in-app, by the rule's name). Editing is the editor opened by a row.
 *
 * The hub decides what the caller receives: a non-admin is served only their own rules, never a global row.
 */
import { targetNameOf } from './nc-model.js'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, Switch, Text, View } from 'react-native'
import {
  DataList,
  DataListRow,
  Icon,
  MenuRow,
  useCapClient,
  useKitLanguage,
  useKitTheme,
  useNotice,
  type KitColumn,
} from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import {
  errorText,
  NcAnySchema,
  NcRulesAnswerSchema,
  type NcCamera,
  type NcTargetInstance,
} from './nc-model.js'
import { callNcAction, useNcAction, type NcData } from './nc-api.js'
import { Muted, NcTabGuardContext, SectionRoot } from './NcUi.js'
import { PickerSheet } from './ui/PickerSheet.js'
import { rulePlainColumns } from './plain-columns.js'
import { RowMenuButton, RowMenuSheet } from './RowMenu.js'
import { RuleEditorHost, type EditingRule } from './RuleEditorHost.js'
import { useRuleRowActions } from './use-rule-row-actions.js'
import { useFamilyWrites, useNcSummaryRules, useNcTimelapseRules } from './editor/family-data.js'
import { NEW_SUMMARY_ID, summaryRowsOf } from './form/summary-source.js'
import { NEW_TIMELAPSE_ID } from './form/timelapse-source.js'
import { enabledCall, notifyMeCalls } from './rules-actions.js'
import { activeRuleSnoozeIds, ruleSnoozeInput, ruleSnoozeState } from './rule-snooze.js'
import { NcSnoozesAnswerSchema } from './nc-model.js'
import {
  buildRuleRows,
  buildRuleTable,
  isNotifyMeRow,
  kindIcon,
  kindLabelKey,
  kindOptions,
  RULE_FILTER_KIND,
  RULE_FILTER_OWNER,
  RULE_FILTER_SCOPE,
  RULE_FILTER_STATE,
  RULE_FILTER_TARGET,
  RULE_OWNER_GLOBAL,
  RULE_SCOPE_CAMERA_PREFIX,
  RULE_STATE_ON,
  switchValue,
  type RuleRow,
  type RuleTableLabels,
} from './rules-table.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'
import { RuleHistoryPage } from './RuleHistoryPage.js'
import { useRuleLastRuns } from './rule-history-api.js'
import { relativeTimeOf } from './form/rule-history-reads.js'
import { lastRunBadge, ruleLastRunLine } from './form/rule-last-run.js'
import { useNow } from './use-now.js'
import type { NcRulePlace } from './use-nc-places.js'
import { RULE_RECALL_TIMEOUT_MS, ruleKey, rulePlaceStatus } from './rule-place.js'

const SCOPE_MANAGE = { scope: 'manage' } as const

export function RulesTab({
  notifiers,
  cameras,
  isAdmin,
  place,
  linkedRule = null,
  initialHistory = null,
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  readonly cameras: NcData<readonly NcCamera[]>
  readonly isAdmin: boolean
  /** The rule in the editor: picked here, named by a link, or remembered from the last time. */
  readonly place: NcRulePlace
  /** The rule a link named: its editor opens at once and says itself when the rule is gone. */
  readonly linkedRule?: EditingRule | null
  /** The rule whose delivery history the app was opened at (admin). */
  readonly initialHistory?: string | null
}): React.JSX.Element {
  const t = useNcT()
  const events = useNcAction('nc.listRules', SCOPE_MANAGE, NcRulesAnswerSchema)
  const timelapse = useNcTimelapseRules()
  const summary = useNcSummaryRules()
  const { rule: placed, open: setEditing, landing } = place
  // A rule's delivery history (admin) takes the editor's place, the table staying mounted under it.
  const [history, setHistory] = useState<{
    readonly ruleId: string
    readonly name?: string
  } | null>(initialHistory === null || linkedRule !== null ? null : { ruleId: initialHistory })
  const [picking, setPicking] = useState(false)
  const [shownLanding, setShownLanding] = useState(landing)
  if (shownLanding !== landing) {
    setShownLanding(landing)
    setHistory(initialHistory === null || linkedRule !== null ? null : { ruleId: initialHistory })
    setPicking(false)
  }

  const reloadEvents = events.reload
  const reloadTimelapse = timelapse.reload
  const reloadSummary = summary.reload
  const reload = useCallback((): void => {
    reloadEvents()
    reloadTimelapse()
    reloadSummary()
  }, [reloadEvents, reloadTimelapse, reloadSummary])

  const rows = useMemo(
    (): readonly RuleRow[] =>
      buildRuleRows(
        {
          events: events.data?.rules ?? [],
          timelapse: timelapse.data ?? [],
          summary: summaryRowsOf(summary.data),
        },
        notifiers.data?.map((n) => n.id) ?? [],
      ),
    [events.data, timelapse.data, summary.data, notifiers.data],
  )
  const reads = { event: events, timelapse, summary }
  // The rule whose editor has opened: a reload that drops its row does not close it.
  const [shownKey, setShownKey] = useState<string | null>(null)
  const [late, setLate] = useState(false)
  const [settled, setSettled] = useState(false)
  const status = rulePlaceStatus({
    rule: placed,
    linked: linkedRule,
    shownKey,
    rows,
    read: placed === null ? null : reads[placed.family],
    late,
    settled,
  })
  const placedKey = placed === null ? null : ruleKey(placed)
  const editing = status === 'open' ? placed : null
  if (editing !== null && shownKey !== placedKey) setShownKey(placedKey)
  const gone = status === 'gone'
  useEffect(() => {
    if (gone) setEditing(null)
  }, [gone, setEditing])
  const waiting = status === 'waiting'
  useEffect(() => {
    if (!waiting) return undefined
    const timer = setTimeout(() => setLate(true), RULE_RECALL_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [waiting])
  const loading = (events.data === undefined && events.error === null) || waiting
  // The error screen of the rule's own list offers only its retry: the rule may still open after it.
  const retrying = events.error !== null && placed?.family === 'event'
  if (!settled && !loading && !retrying && editing === null) setSettled(true)
  /** The person opens a rule: at once, whatever the lists say. */
  const pickRule = (rule: EditingRule): void => {
    setShownKey(ruleKey(rule))
    setEditing(rule)
  }
  // Events are the section's core: their failure is the screen's. A family that failed is a notice, never a blank.
  const partial = timelapse.error !== null || summary.error !== null
  const canCreateSummary = summary.data?.canAuthor === true

  const off = rows.filter((r) => !r.enabled).length
  const actions = loading
    ? []
    : [
        {
          id: 'new',
          icon: 'plus',
          label: t('app.rules.new'),
          onPress: () => setPicking(true),
        },
      ]

  const editingRow =
    editing === null
      ? undefined
      : rows.find((r) => r.family === editing.family && r.ruleId === editing.ruleId)

  return (
    <View style={styles.fill}>
      {editing === null ? null : (
        <NcTabGuardContext.Provider value={place.guard}>
          <RuleEditorHost
            key={ruleKey(editing)}
            editing={editing}
            row={editingRow}
            notifiers={notifiers.data ?? []}
            onClose={() => setEditing(null)}
            onChanged={reload}
          />
        </NcTabGuardContext.Provider>
      )}
      {/* The table stays mounted under the editor so its search, filters and sort come back as they were. */}
      {history === null || editing !== null ? null : (
        <RuleHistoryPage
          key={history.ruleId}
          ruleId={history.ruleId}
          {...(history.name === undefined ? {} : { name: history.name })}
          cameras={cameras.data ?? []}
          notifiers={notifiers.data ?? []}
          onClose={() => setHistory(null)}
        />
      )}
      <View style={editing === null && history === null ? styles.fill : styles.hidden}>
        <SectionRoot
          title={t('app.sections.rules')}
          subtitle={loading ? undefined : t('app.rules.subtitle', { count: rows.length, off })}
          actions={actions}
          scroll={false}
        >
          {partial ? <Muted text={t('app.rules.partialFailed')} /> : null}
          <RulesTable
            rows={rows}
            loading={loading}
            error={events.error}
            onRetry={reload}
            notifiers={notifiers.data ?? []}
            cameras={cameras.data ?? []}
            isAdmin={isAdmin}
            onOpen={(row) => pickRule({ family: row.family, ruleId: row.ruleId })}
            onHistory={(row) => {
              setEditing(null)
              setHistory({ ruleId: row.ruleId, name: row.name })
            }}
            onChanged={reload}
            onCreate={() => setPicking(true)}
          />
          {picking ? (
            <PickerSheet
              title={t('app.rules.newKindTitle')}
              doneLabel={t('app.close')}
              onClose={() => setPicking(false)}
            >
              <MenuRow
                label={t('app.rules.newEvent')}
                icon="bell"
                onPress={() => {
                  setPicking(false)
                  setEditing({ family: 'event', ruleId: 'new' })
                }}
              />
              <MenuRow
                label={t('app.rules.newTimelapse')}
                icon={kindIcon('timelapse')}
                onPress={() => {
                  setPicking(false)
                  setEditing({ family: 'timelapse', ruleId: NEW_TIMELAPSE_ID })
                }}
              />
              {canCreateSummary ? (
                <MenuRow
                  label={t('app.rules.newSummary')}
                  icon={kindIcon('summary')}
                  onPress={() => {
                    setPicking(false)
                    setEditing({ family: 'summary', ruleId: NEW_SUMMARY_ID })
                  }}
                />
              ) : null}
            </PickerSheet>
          ) : null}
        </SectionRoot>
      </View>
    </View>
  )
}

const NO_INPUT = {}

function RulesTable({
  rows,
  loading,
  error,
  onRetry,
  notifiers,
  cameras,
  isAdmin,
  onOpen,
  onHistory,
  onChanged,
  onCreate,
}: {
  readonly rows: readonly RuleRow[]
  readonly loading: boolean
  readonly error: string | null
  readonly onRetry: () => void
  readonly notifiers: readonly NcTargetInstance[]
  readonly cameras: readonly NcCamera[]
  readonly isAdmin: boolean
  readonly onOpen: (row: RuleRow) => void
  readonly onHistory: (row: RuleRow) => void
  readonly onChanged: () => void
  readonly onCreate: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const language = useKitLanguage().resolved
  const client = useCapClient()
  const notice = useNotice()
  const writes = useFamilyWrites()
  const rowActions = useRuleRowActions(onChanged)
  const snoozes = useNcAction('nc.listSnoozes', NO_INPUT, NcSnoozesAnswerSchema)
  const reloadSnoozes = snoozes.reload
  const lastRuns = useRuleLastRuns(isAdmin)
  const now = useNow(60_000)
  // The switch the person flipped, shown at once; put back when the hub refuses. Keyed by row.
  const [optimistic, setOptimistic] = useState<Readonly<Record<string, boolean>>>({})
  const [menuFor, setMenuFor] = useState<RuleRow | null>(null)

  const shown = useMemo(
    (): readonly RuleRow[] =>
      rows.map((row) => {
        if (!(row.key in optimistic)) return row
        const value = optimistic[row.key] === true
        // A global row's switch is the caller's own opt-out; any other row's switch is the rule itself.
        return isNotifyMeRow(row)
          ? { ...row, ownOptedOut: value ? [] : row.ownTargetIds }
          : { ...row, enabled: value }
      }),
    [rows, optimistic],
  )

  const kinds = useMemo(() => kindOptions(rows, isAdmin), [rows, isAdmin])
  const labels = useMemo(
    (): RuleTableLabels => ({
      name: t('app.rules.col.name'),
      on: t('app.rules.col.on'),
      kind: t('app.rules.col.kind'),
      scope: t('app.rules.col.scope'),
      targets: t('app.rules.col.targets'),
      owner: t('app.rules.col.owner'),
      lastFired: t('app.rules.col.lastFired'),
      filterKind: t('app.rules.filterBy.kind'),
      filterState: t('app.rules.filterBy.state'),
      filterTarget: t('app.rules.filterBy.target'),
      filterScope: t('app.rules.filterBy.scope'),
      filterOwner: t('app.rules.filterBy.owner'),
      kindName: (kind) => t(kindLabelKey(kind)),
      scopeText: (row) => scopeText(row, t),
      targetsText: (count) => t('app.rules.targetCount', { count }),
    }),
    [t],
  )
  const definition = useMemo(
    () => buildRuleTable(labels, { isAdmin, kinds }),
    [labels, isAdmin, kinds],
  )
  const table = useDataTable(definition, shown)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )

  const sourceLabels = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of rows) {
      for (const s of row.sources) map.set(s.id, s.origin === 'family' ? t(s.label) : s.label)
    }
    return map
  }, [rows, t])

  const optionLabel = (filterId: string, value: string): string | undefined => {
    switch (filterId) {
      case RULE_FILTER_KIND:
        return t(kindLabelKey(value))
      case RULE_FILTER_STATE:
        return t(value === RULE_STATE_ON ? 'app.rules.stateOn' : 'app.rules.stateOff')
      case RULE_FILTER_TARGET:
        return targetNameOf(value, notifiers, t('app.rules.targetOther'))
      case RULE_FILTER_SCOPE:
        return value.startsWith(RULE_SCOPE_CAMERA_PREFIX)
          ? (cameras.find((c) => String(c.id) === value.slice(RULE_SCOPE_CAMERA_PREFIX.length))
              ?.name ?? value.slice(RULE_SCOPE_CAMERA_PREFIX.length))
          : sourceLabels.get(value)
      case RULE_FILTER_OWNER:
        return t(value === RULE_OWNER_GLOBAL ? 'app.rules.owner.global' : 'app.rules.owner.mine')
      default:
        return undefined
    }
  }

  const cameraName = useCallback(
    (id: number): string => cameras.find((c) => c.id === id)?.name ?? String(id),
    [cameras],
  )

  // save-discard: instant per-rule switch, applied at once and rolled back on refusal (planning#675)
  const setEnabled = (row: RuleRow, enabled: boolean): void => {
    setOptimistic((held) => ({ ...held, [row.key]: enabled }))
    const call = enabledCall(row, enabled)
    const applied = isNotifyMeRow(row)
      ? Promise.all(
          notifyMeCalls(row, enabled).map((c) =>
            callNcAction(client, c.action, c.input, NcAnySchema),
          ),
        ).then(() => undefined)
      : row.family === 'event'
        ? callNcAction(client, call.action, call.input, NcAnySchema).then(() => undefined)
        : writes.setEnabled(row.family, row.ruleId, enabled)
    applied.then(
      () => {
        onChanged()
        setOptimistic((held) => withoutKey(held, row.key))
      },
      (err: unknown) => {
        setOptimistic((held) => withoutKey(held, row.key))
        notice({ title: t('app.write.failedTitle'), message: errorText(err) })
      },
    )
  }

  const menuProp = (row: RuleRow): { readonly menu?: NonNullable<ReturnType<typeof menuOf>> } => {
    const menu = menuOf(row)
    return menu === undefined ? {} : { menu }
  }
  // save-discard: one-shot snooze action from the row menu, applied at once (planning#675)
  const toggleSnooze = (row: RuleRow, snoozed: boolean): void => {
    const ids = snoozed
      ? activeRuleSnoozeIds(snoozes.data?.snoozes ?? [], row.ruleId, Date.now())
      : []
    const calls = snoozed
      ? ids.map((snoozeId) => callNcAction(client, 'nc.cancelSnooze', { snoozeId }, NcAnySchema))
      : [callNcAction(client, 'nc.createSnooze', ruleSnoozeInput(row.ruleId), NcAnySchema)]
    Promise.all(calls).then(
      () => reloadSnoozes(),
      (err: unknown) => notice({ title: t('app.write.failedTitle'), message: errorText(err) }),
    )
  }

  const menuOf = (row: RuleRow) => {
    const snoozeState = ruleSnoozeState(row, snoozes.data?.snoozes, Date.now())
    const snooze =
      snoozeState === 'snoozable' || snoozeState === 'snoozed'
        ? [
            {
              id: 'snooze',
              label: t(snoozeState === 'snoozed' ? 'app.rules.snoozeEnd' : 'app.rules.snooze30'),
              icon: 'bell-off',
              destructive: false,
              onPress: () => toggleSnooze(row, snoozeState === 'snoozed'),
            },
          ]
        : []
    // A global row that reaches the caller carries its "Notify me" on the switch, so the menu stays empty for it.
    const notify = isNotifyMeRow(row)
      ? []
      : row.ownTargetIds.map((targetId) => {
          const optedOut = row.ownOptedOut.includes(targetId)
          const target = targetNameOf(targetId, notifiers, t('app.rules.targetOther'))
          return {
            id: `notify:${targetId}`,
            label: t(optedOut ? 'app.rules.notifyMeOn' : 'app.rules.notifyMeOff', { target }),
            icon: 'bell',
            destructive: false,
            onPress: () => void rowActions.toggleNotify(row, targetId, optedOut),
          }
        })
    // The delivery history is admin (`getHistory`): the way in is offered only to an admin.
    const deliveries = isAdmin
      ? [
          {
            id: 'history',
            label: t('v2.nc.rules.history.action'),
            icon: 'scroll-text',
            destructive: false,
            onPress: () => onHistory(row),
          },
        ]
      : []
    const manage = row.readOnly
      ? []
      : [
          {
            id: 'duplicate',
            label: t('app.rules.duplicate'),
            icon: 'copy',
            destructive: false,
            onPress: () => void rowActions.duplicate(row),
          },
          {
            id: 'delete',
            label: t('app.rules.delete'),
            icon: 'trash',
            destructive: true,
            onPress: () => void rowActions.remove(row),
          },
        ]
    const items = [...snooze, ...notify, ...deliveries, ...manage]
    return items.length === 0 ? undefined : items
  }

  /** The "Last run" line of a rule: what a read that ANSWERED may claim, nothing for a viewer who is not asked. */
  const lastRunBadgesOf = (
    ruleId: string,
  ): readonly {
    readonly label: string
    readonly tone: 'success' | 'warning' | 'danger' | 'neutral'
  }[] => {
    const badge = lastRunBadge(ruleLastRunLine(lastRuns, ruleId), {
      label: t('v2.nc.rules.lastRun.label'),
      when: (at) => {
        const relative = relativeTimeOf(at, now)
        return relative === null
          ? new Date(at).toLocaleDateString(language)
          : t(relative.key, relative.count === undefined ? undefined : { count: relative.count })
      },
      word: (key, count) => t(key, count === undefined ? undefined : { count }),
      unavailable: t('v2.nc.rules.lastRun.unavailable'),
    })
    return badge === undefined ? [] : [badge]
  }

  const plain = rulePlainColumns(labels, language)
  const columns: readonly KitColumn<RuleRow>[] = [
    plain.name,
    {
      id: 'on',
      label: labels.on,
      mobile: 'keep',
      width: 72,
      headerIcon: 'power',
      cell: (row) => (
        <Switch
          value={switchValue(row)}
          disabled={row.readOnly && !isNotifyMeRow(row)}
          accessibilityLabel={t(isNotifyMeRow(row) ? 'app.rules.notifyMe' : 'app.rules.enabled')}
          onValueChange={(next) => setEnabled(row, next)}
          trackColor={{ true: colors.primary, false: colors.border }}
        />
      ),
    },
    plain.kind,
    {
      id: 'scope',
      label: labels.scope,
      mobile: 'detail',
      width: 'flex',
      text: (row) => (row.cameraIds === null ? null : scopeText(row, t, cameraName)),
      cell: (row) => <ScopeCell row={row} text={scopeText(row, t, cameraName)} />,
    },
    plain.targets,
    ...(isAdmin
      ? [
          {
            id: 'owner',
            label: labels.owner,
            mobile: 'hidden' as const,
            width: 90,
            text: (row: RuleRow) =>
              t(row.global ? 'app.rules.owner.global' : 'app.rules.owner.mine'),
          },
        ]
      : []),
    plain.lastFired,
    {
      id: 'menu',
      label: t('app.rules.col.actions'),
      mobile: 'keep',
      width: 48,
      align: 'end',
      headerIcon: 'more',
      cell: (row) =>
        menuOf(row) === undefined ? (
          <View />
        ) : (
          <RowMenuButton label={t('app.rules.menu')} onPress={() => setMenuFor(row)} />
        ),
    },
  ]

  return (
    <View style={styles.fill}>
      <DataList
        table={table}
        sortColumns={sortColumns}
        columns={columns}
        keyExtractor={(row: RuleRow) => row.key}
        defaultOrder={(row: RuleRow) => row.name}
        searchPlaceholder={t('app.rules.search')}
        optionLabel={optionLabel}
        emptyText={t('app.rules.noMatch')}
        state={loading ? 'loading' : error !== null ? 'error' : 'ready'}
        error={{ message: error ?? '', onRetry }}
        empty={{
          icon: 'bell',
          title: t('app.rules.none'),
          action: { label: t('app.rules.new'), onPress: onCreate },
        }}
        onRowPress={onOpen}
        renderRow={(row: RuleRow, fold) => (
          <DataListRow
            title={row.name}
            titleLines={2}
            subtitle={fold.detail}
            thumbnail={{ glyph: kindIcon(row.kind) }}
            dimmed={!switchValue(row)}
            onPress={() => onOpen(row)}
            {...(row.readOnly && !isNotifyMeRow(row)
              ? {}
              : {
                  control: {
                    kind: 'switch' as const,
                    value: switchValue(row),
                    label: t(isNotifyMeRow(row) ? 'app.rules.notifyMe' : 'app.rules.enabled'),
                    onChange: (next: boolean) => setEnabled(row, next),
                  },
                })}
            badges={[...badgesOf(row, isAdmin, t), ...lastRunBadgesOf(row.ruleId)]}
            {...menuProp(row)}
          />
        )}
      />
      {menuFor === null ? null : (
        <RowMenuSheet
          title={menuFor.name}
          items={menuOf(menuFor) ?? []}
          onClose={() => setMenuFor(null)}
        />
      )}
    </View>
  )
}

/** "2 cameras" / "All cameras" for a camera rule; the source's name for any other rule. */
function scopeText(
  row: RuleRow,
  t: ReturnType<typeof useNcT>,
  cameraName?: (id: number) => string,
): string {
  if (row.cameraIds !== null) {
    if (row.cameraIds.length === 0) return t('app.rules.allCameras')
    if (row.cameraIds.length === 1 && cameraName !== undefined) {
      return cameraName(row.cameraIds[0] ?? 0)
    }
    return t('app.rules.cameraCount', { count: row.cameraIds.length })
  }
  return row.sources.map((s) => (s.origin === 'family' ? t(s.label) : s.label)).join(', ')
}

function badgesOf(row: RuleRow, isAdmin: boolean, t: ReturnType<typeof useNcT>) {
  return [
    ...(isAdmin && row.global
      ? [{ label: t('app.rules.global'), tone: 'info' as const, icon: 'globe' }]
      : []),
    ...row.sources.map((s) => ({
      label: s.origin === 'family' ? t(s.label) : s.label,
      icon: s.icon,
    })),
  ]
}

function ScopeCell({
  row,
  text,
}: {
  readonly row: RuleRow
  readonly text: string
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.scope}>
      {row.cameraIds === null && row.sources[0] !== undefined ? (
        <Icon name={row.sources[0].icon} size={14} color={colors.foregroundMuted} />
      ) : null}
      <Text numberOfLines={1} style={[styles.scopeText, { color: colors.foregroundMuted }]}>
        {text}
      </Text>
    </View>
  )
}

function withoutKey(
  held: Readonly<Record<string, boolean>>,
  key: string,
): Readonly<Record<string, boolean>> {
  return Object.fromEntries(Object.entries(held).filter(([k]) => k !== key))
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  scope: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  scopeText: { fontSize: TYPOGRAPHY.size.md, flexShrink: 1 },
})
