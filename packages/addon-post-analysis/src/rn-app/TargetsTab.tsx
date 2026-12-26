/**
 * TargetsTab — the person's own notifiers as ONE table: the kit's `DataList` over a headless definition
 * (`targets-table.ts`) with search, a Type and a State filter, header sort and a stable order (a switch never
 * moves its row). A row carries one instant control — the on/off switch, applied at once and put back with a
 * notice when the hub refuses — and a `⋯` menu with Edit, Send a test and Delete (Delete confirms in-app, by the
 * device's name). Rows come from the notifier instances the hub serves for the person and every write re-checks
 * that the row is theirs (`nc-target-writes`). The form behind Edit is a draft with Save and Discard.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, Switch, View } from 'react-native'
import {
  DataList,
  DataListRow,
  useConfirm,
  useKitTheme,
  useNotice,
  type KitColumn,
} from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import { targetPlainColumns } from './plain-columns.js'
import { errorText, type NcTargetInstance } from './nc-model.js'
import { switchShown, toggleSwitch } from './optimistic-switch.js'
import { useSwitchOverlay } from './use-switch-overlay.js'
import { createBusyGuard, targetMenuItems, type TargetActionDeps } from './targets-actions.js'
import { useNcTargetKinds, useNcTargetWrites, type NcData } from './nc-api.js'
import { Muted, SectionRoot } from './NcUi.js'
import { RowMenuButton, RowMenuSheet, type RowMenuItem } from './RowMenu.js'
import { kindsToAdd } from './nc-target-form.js'
import { TargetEditor } from './TargetEditor.js'
import {
  buildTargetRows,
  buildTargetTable,
  TARGET_FILTER_KIND,
  TARGET_FILTER_STATE,
  type TargetRow,
  type TargetTableLabels,
} from './targets-table.js'
import { useNcT } from './use-nc-t.js'

type Editing = { readonly target: NcTargetInstance | null } | null

export function TargetsTab({
  notifiers,
  isAdmin,
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  /** What a person may add and fill is less than an administrator (`person-notifier-policy`). */
  readonly isAdmin: boolean
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const confirm = useConfirm()
  const notice = useNotice()
  const kinds = useNcTargetKinds()
  const writes = useNcTargetWrites()
  const [editing, setEditing] = useState<Editing>(null)
  const busy = useMemo(() => createBusyGuard(), [])
  const [menuFor, setMenuFor] = useState<TargetRow | null>(null)

  const instances = notifiers.data
  const baseRows = useMemo(
    () => buildTargetRows(instances ?? [], kinds.data ?? []),
    [instances, kinds.data],
  )
  // The switch the person flipped, shown at once and settled when the re-read agrees (`optimistic-switch`).
  const serverState = useMemo(
    () => Object.fromEntries(baseRows.map((r) => [r.id, r.enabled])),
    [baseRows],
  )
  const { overlay, update } = useSwitchOverlay(serverState)
  const rows = useMemo(
    (): readonly TargetRow[] =>
      baseRows.map((row) => ({
        ...row,
        enabled: switchShown(overlay, row.id, row.enabled),
      })),
    [baseRows, overlay],
  )

  const labels = useMemo(
    (): TargetTableLabels => ({
      name: t('app.rules.col.name'),
      on: t('app.rules.col.on'),
      kind: t('app.targets.col.kind'),
      filterKind: t('app.targets.filterBy.kind'),
      filterState: t('app.rules.filterBy.state'),
    }),
    [t],
  )
  const definition = useMemo(() => buildTargetTable(labels), [labels])
  const table = useDataTable(definition, rows)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )

  const title = t('app.sections.targets')
  const reload = notifiers.reload

  const optionLabel = (filterId: string, value: string): string | undefined => {
    if (filterId === TARGET_FILTER_KIND) return rows.find((r) => r.kind === value)?.kindLabel
    if (filterId === TARGET_FILTER_STATE)
      return t(value === 'true' ? 'app.rules.stateOn' : 'app.rules.stateOff')
    return undefined
  }

  // save-discard: instant on/off of one own notifier, parity with the viewer screen it replaces (planning#675)
  const setEnabled = (row: TargetRow, enabled: boolean): void => {
    void toggleSwitch(row.id, enabled, {
      update,
      apply: () => writes.setEnabled(row.id, enabled),
      reload,
      refused: (err) => notice({ title: t('app.write.failedTitle'), message: errorText(err) }),
    })
  }

  const actionDeps: TargetActionDeps = {
    kindsLoaded: kinds.data !== undefined,
    instanceOf: (id) => instances?.find((n) => n.id === id),
    busy,
    openEditor: (target) => setEditing({ target }),
    test: (id) => writes.test(id),
    remove: (id) => writes.remove(id),
    confirmDelete: (row) =>
      confirm({
        title: t('app.targets.deleteTitle'),
        message: t('app.targets.deleteMessage', { name: row.name }),
        confirmLabel: t('app.rules.delete'),
        destructive: true,
      }),
    reload,
    notice: (title, message) => notice({ title, message }),
    failedTitle: t('app.write.failedTitle'),
    missingText: t('app.targets.editMissing'),
    testTexts: {
      ok: t('app.targets.testOk'),
      unavailable: t('app.targets.testUnavailable'),
      failed: {
        refused: t('app.targets.testRefused'),
        'timed-out': t('app.targets.testTimedOut'),
        'not-delivered': t('app.targets.testFail'),
      },
    },
    errorText,
    labels: {
      edit: t('app.edit'),
      test: t('app.targets.test'),
      remove: t('app.rules.delete'),
    },
  }
  const menuOf = (row: TargetRow): readonly RowMenuItem[] => targetMenuItems(row, actionDeps)

  const plain = targetPlainColumns(definition, labels)
  const columns: readonly KitColumn<TargetRow>[] = [
    plain.name,
    {
      id: 'on',
      label: labels.on,
      mobile: 'keep',
      width: 72,
      headerIcon: 'power',
      cell: (row) =>
        row.switchable ? (
          <Switch
            value={row.enabled}
            accessibilityLabel={t('app.rules.enabled')}
            onValueChange={(next) => setEnabled(row, next)}
            trackColor={{ true: colors.primary, false: colors.border }}
          />
        ) : (
          <View />
        ),
    },
    plain.kind,
    {
      id: 'menu',
      label: t('app.rules.col.actions'),
      mobile: 'keep',
      width: 48,
      align: 'end',
      headerIcon: 'more',
      cell: (row) => (
        <RowMenuButton label={t('app.targets.menu')} onPress={() => setMenuFor(row)} />
      ),
    },
  ]

  const addable = useMemo(() => kindsToAdd(kinds.data ?? [], isAdmin), [kinds.data, isAdmin])
  const canCreate = addable.length > 0
  const loading = instances === undefined && notifiers.error === null
  const create = (): void => setEditing({ target: null })
  const actions =
    canCreate && !loading
      ? [
          {
            id: 'new',
            icon: 'plus',
            label: t('app.targets.new'),
            onPress: create,
          },
        ]
      : []

  return (
    <SectionRoot
      title={title}
      subtitle={
        instances === undefined ? undefined : t('app.targets.subtitle', { count: instances.length })
      }
      actions={actions}
      scroll={false}
    >
      {kinds.error !== null ? <Muted text={kinds.error} /> : null}
      {kinds.data !== undefined && !canCreate ? <Muted text={t('app.targets.adminAdds')} /> : null}
      <View style={styles.fill}>
        <DataList
          table={table}
          sortColumns={sortColumns}
          columns={columns}
          keyExtractor={(row: TargetRow) => row.key}
          defaultOrder={(row: TargetRow) => row.name}
          searchPlaceholder={t('app.targets.search')}
          optionLabel={optionLabel}
          emptyText={t('app.targets.noMatch')}
          state={loading ? 'loading' : notifiers.error !== null ? 'error' : 'ready'}
          error={{
            message: `${t('app.targets.loadFailed')}\n${notifiers.error ?? ''}`,
            onRetry: reload,
          }}
          empty={{
            icon: 'bell',
            title: t('app.targets.none'),
            ...(canCreate ? { action: { label: t('app.targets.new'), onPress: create } } : {}),
          }}
          renderRow={(row: TargetRow, fold) => (
            <DataListRow
              title={row.name}
              subtitle={fold.detail}
              thumbnail={{ glyph: 'bell' }}
              dimmed={!row.enabled}
              {...(row.switchable
                ? {
                    control: {
                      kind: 'switch' as const,
                      value: row.enabled,
                      label: t('app.rules.enabled'),
                      onChange: (next: boolean) => setEnabled(row, next),
                    },
                  }
                : {})}
              menu={menuOf(row)}
            />
          )}
        />
      </View>
      {menuFor === null ? null : (
        <RowMenuSheet
          title={menuFor.name}
          items={menuOf(menuFor)}
          onClose={() => setMenuFor(null)}
        />
      )}
      {editing !== null && kinds.data !== undefined ? (
        <TargetEditor
          kinds={editing.target === null ? addable : kinds.data}
          othersByAdmin={addable.length < kinds.data.length}
          isAdmin={isAdmin}
          target={editing.target}
          writes={writes}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            reload()
          }}
        />
      ) : null}
    </SectionRoot>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
})
