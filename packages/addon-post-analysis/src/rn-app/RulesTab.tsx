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
import React, { useCallback, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native'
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
  NcSuccessSchema,
  type NcCamera,
  type NcTargetInstance,
} from './nc-model.js'
import { callNcAction, useNcAction, useNcConfirmedWrite, type NcData } from './nc-api.js'
import { Muted, SectionRoot } from './NcUi.js'
import { PickerSheet } from './ui/PickerSheet.js'
import { RuleEditorScreen } from './editor/RuleEditorScreen.js'
import { SummaryEditorScreen } from './editor/SummaryEditorScreen.js'
import { TimelapseEditorScreen } from './editor/TimelapseEditorScreen.js'
import { useFamilyWrites, useNcSummaryRules, useNcTimelapseRules } from './editor/family-data.js'
import { NEW_SUMMARY_ID } from './form/summary-source.js'
import { NEW_TIMELAPSE_ID } from './form/timelapse-source.js'
import {
  deleteCall,
  deleteConfirm,
  duplicateCall,
  enabledCall,
  notifyMeCall,
  notifyMeCalls,
} from './rules-actions.js'
import {
  buildRuleRows,
  buildRuleTable,
  isNotifyMeRow,
  kindIcon,
  kindLabelKey,
  kindOptions,
  RULE_FILTER_CAMERA,
  RULE_FILTER_KIND,
  RULE_FILTER_OWNER,
  RULE_FILTER_SOURCE,
  RULE_FILTER_STATE,
  RULE_FILTER_TARGET,
  RULE_OWNER_GLOBAL,
  switchValue,
  type RuleRow,
  type RuleTableLabels,
} from './rules-table.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const SCOPE_MANAGE = { scope: 'manage' } as const

/** The rule being edited: its family and id (`new` / the family's new id opens the editor on a blank rule). */
type Editing = { readonly family: RuleRow['family']; readonly ruleId: string } | null

export function RulesTab({
  notifiers,
  cameras,
  isAdmin,
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  readonly cameras: NcData<readonly NcCamera[]>
  readonly isAdmin: boolean
}): React.JSX.Element {
  const t = useNcT()
  const events = useNcAction('nc.listRules', SCOPE_MANAGE, NcRulesAnswerSchema)
  const timelapse = useNcTimelapseRules()
  const summary = useNcSummaryRules()
  const [editing, setEditing] = useState<Editing>(null)
  const [picking, setPicking] = useState(false)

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
          summary: summary.data?.rules ?? [],
        },
        notifiers.data?.map((n) => n.id) ?? [],
      ),
    [events.data, timelapse.data, summary.data, notifiers.data],
  )
  const loading = events.data === undefined && events.error === null
  // Events are the section's core: their failure is the screen's. A family that failed is a notice, never a blank.
  const partial = timelapse.error !== null || summary.error !== null
  const canCreateSummary = summary.data?.canAuthor === true

  const off = rows.filter((r) => !r.enabled).length
  const actions = loading
    ? []
    : [{ id: 'new', icon: 'plus', label: t('app.rules.new'), onPress: () => setPicking(true) }]

  return (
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
        onOpen={(row) => setEditing({ family: row.family, ruleId: row.ruleId })}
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
      {editing === null ? null : (
        <RuleEditor
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            reload()
          }}
        />
      )}
    </SectionRoot>
  )
}

function RuleEditor({
  editing,
  onClose,
  onSaved,
}: {
  readonly editing: NonNullable<Editing>
  readonly onClose: () => void
  readonly onSaved: () => void
}): React.JSX.Element {
  if (editing.family === 'timelapse') {
    return <TimelapseEditorScreen ruleId={editing.ruleId} onClose={onClose} onSaved={onSaved} />
  }
  if (editing.family === 'summary') {
    return <SummaryEditorScreen ruleId={editing.ruleId} onClose={onClose} onSaved={onSaved} />
  }
  return <RuleEditorScreen ruleId={editing.ruleId} onClose={onClose} onSaved={onSaved} />
}

function RulesTable({
  rows,
  loading,
  error,
  onRetry,
  notifiers,
  cameras,
  isAdmin,
  onOpen,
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
  readonly onChanged: () => void
  readonly onCreate: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const language = useKitLanguage().resolved
  const client = useCapClient()
  const notice = useNotice()
  const write = useNcConfirmedWrite()
  const writes = useFamilyWrites()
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
      filterCamera: t('app.rules.filterBy.camera'),
      filterSource: t('app.rules.filterBy.source'),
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
        return t(value === 'true' ? 'app.rules.stateOn' : 'app.rules.stateOff')
      case RULE_FILTER_TARGET:
        return notifiers.find((n) => n.id === value)?.name ?? t('app.rules.targetOther')
      case RULE_FILTER_CAMERA:
        return cameras.find((c) => String(c.id) === value)?.name ?? value
      case RULE_FILTER_SOURCE:
        return sourceLabels.get(value)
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

  const remove = async (row: RuleRow): Promise<void> => {
    const call = deleteCall(row)
    const copy = deleteConfirm(row, t)
    const done = await write({
      action: call.action,
      input: call.input,
      schema: NcSuccessSchema,
      title: copy.title,
      message: copy.message,
      confirmLabel: copy.confirmLabel,
      destructive: true,
    })
    if (done !== null) onChanged()
  }

  const duplicate = (row: RuleRow): void => {
    const call = duplicateCall(row, t('app.rules.duplicateName', { name: row.name }))
    callNcAction(client, call.action, call.input, NcAnySchema).then(
      () => onChanged(),
      (err: unknown) => notice({ title: t('app.write.failedTitle'), message: errorText(err) }),
    )
  }

  // The caller opting one of their own notifiers in or out of a rule they can edit (a global rule's own switch does it).
  const toggleNotify = (row: RuleRow, targetId: string, enabled: boolean): void => {
    const call = notifyMeCall(row, targetId, enabled)
    callNcAction(client, call.action, call.input, NcAnySchema).then(
      () => onChanged(),
      (err: unknown) => notice({ title: t('app.write.failedTitle'), message: errorText(err) }),
    )
  }

  const menuProp = (row: RuleRow): { readonly menu?: NonNullable<ReturnType<typeof menuOf>> } => {
    const menu = menuOf(row)
    return menu === undefined ? {} : { menu }
  }
  const menuOf = (row: RuleRow) => {
    // A global row that reaches the caller carries its "Notify me" on the switch, so the menu stays empty for it.
    const notify = isNotifyMeRow(row)
      ? []
      : row.ownTargetIds.map((targetId) => {
          const optedOut = row.ownOptedOut.includes(targetId)
          const target =
            notifiers.find((n) => n.id === targetId)?.name ?? t('app.rules.targetOther')
          return {
            id: `notify:${targetId}`,
            label: t(optedOut ? 'app.rules.notifyMeOn' : 'app.rules.notifyMeOff', { target }),
            icon: 'bell',
            destructive: false,
            onPress: () => toggleNotify(row, targetId, optedOut),
          }
        })
    const manage = row.readOnly
      ? []
      : [
          {
            id: 'duplicate',
            label: t('app.rules.duplicate'),
            icon: 'copy',
            destructive: false,
            onPress: () => duplicate(row),
          },
          {
            id: 'delete',
            label: t('app.rules.delete'),
            icon: 'trash',
            destructive: true,
            onPress: () => void remove(row),
          },
        ]
    const items = [...notify, ...manage]
    return items.length === 0 ? undefined : items
  }

  const columns: readonly KitColumn<RuleRow>[] = [
    { id: 'name', label: labels.name, mobile: 'primary', width: 'flex' },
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
    { id: 'kind', label: labels.kind, mobile: 'detail', width: 140 },
    {
      id: 'scope',
      label: labels.scope,
      mobile: 'detail',
      width: 'flex',
      text: (row) => (row.cameraIds === null ? null : scopeText(row, t, cameraName)),
      cell: (row) => <ScopeCell row={row} text={scopeText(row, t, cameraName)} />,
    },
    { id: 'targets', label: labels.targets, mobile: 'detail', width: 110 },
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
    {
      id: 'lastFired',
      label: labels.lastFired,
      mobile: 'hidden',
      width: 110,
      text: (row) =>
        row.lastFiredAt === undefined || row.lastFiredAt === 0
          ? null
          : new Date(row.lastFiredAt).toLocaleDateString(language),
    },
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('app.rules.menu')}
            hitSlop={8}
            onPress={() => setMenuFor(row)}
          >
            <Icon name="more" size={20} color={colors.foregroundMuted} />
          </Pressable>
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
            badges={badgesOf(row, isAdmin, t)}
            {...menuProp(row)}
          />
        )}
      />
      {menuFor === null ? null : (
        <PickerSheet
          title={menuFor.name}
          doneLabel={t('app.close')}
          onClose={() => setMenuFor(null)}
        >
          {(menuOf(menuFor) ?? []).map((item) => (
            <MenuRow
              key={item.id}
              label={item.label}
              icon={item.icon}
              destructive={item.id === 'delete'}
              onPress={() => {
                setMenuFor(null)
                item.onPress()
              }}
            />
          ))}
        </PickerSheet>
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
  scope: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  scopeText: { fontSize: TYPOGRAPHY.size.md, flexShrink: 1 },
})
