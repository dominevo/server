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
import { errorText, type NcTargetInstance } from './nc-model.js'
import { useNcTargetKinds, useNcTargetWrites, type NcData } from './nc-api.js'
import { Muted, SectionRoot } from './NcUi.js'
import { RowMenuButton, RowMenuSheet, type RowMenuItem } from './RowMenu.js'
import { TargetEditor } from './TargetEditor.js'
import {
  buildTargetRows,
  buildTargetTable,
  TARGET_FILTER_KIND,
  TARGET_FILTER_STATE,
  testOutcomeText,
  type TargetRow,
  type TargetTableLabels,
} from './targets-table.js'
import { useNcT } from './use-nc-t.js'

type Editing = { readonly target: NcTargetInstance | null } | null

export function TargetsTab({
  notifiers,
  userId,
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  readonly userId: string
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const confirm = useConfirm()
  const notice = useNotice()
  const kinds = useNcTargetKinds()
  const writes = useNcTargetWrites(userId)
  const [editing, setEditing] = useState<Editing>(null)
  // The switch the person flipped, shown at once; put back when the hub refuses. Keyed by target id.
  const [optimistic, setOptimistic] = useState<Readonly<Record<string, boolean>>>({})
  const [menuFor, setMenuFor] = useState<TargetRow | null>(null)

  const instances = notifiers.data
  const rows = useMemo(
    (): readonly TargetRow[] =>
      buildTargetRows(instances ?? [], kinds.data ?? []).map((row) =>
        row.id in optimistic ? { ...row, enabled: optimistic[row.id] === true } : row,
      ),
    [instances, kinds.data, optimistic],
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

  const instanceOf = (row: TargetRow): NcTargetInstance | undefined =>
    instances?.find((n) => n.id === row.id)

  const withoutKey = (held: Readonly<Record<string, boolean>>, id: string) =>
    Object.fromEntries(Object.entries(held).filter(([k]) => k !== id))

  // save-discard: instant on/off of one own notifier, parity with the viewer screen it replaces (planning#675)
  const setEnabled = (row: TargetRow, enabled: boolean): void => {
    setOptimistic((held) => ({ ...held, [row.id]: enabled }))
    writes.setEnabled(row.id, enabled).then(
      () => {
        reload()
        setOptimistic((held) => withoutKey(held, row.id))
      },
      (err: unknown) => {
        setOptimistic((held) => withoutKey(held, row.id))
        notice({ title: t('app.write.failedTitle'), message: errorText(err) })
      },
    )
  }
  const test = async (row: TargetRow): Promise<void> => {
    try {
      const result = await writes.test(row.id)
      notice({
        title: row.name,
        message: testOutcomeText(result, {
          ok: t('app.targets.testOk'),
          unavailable: t('app.targets.testUnavailable'),
          failed: t('app.targets.testFail'),
        }),
      })
    } catch (err) {
      notice({ title: t('app.write.failedTitle'), message: errorText(err) })
    }
  }
  const remove = async (row: TargetRow): Promise<void> => {
    const agreed = await confirm({
      title: t('app.targets.deleteTitle'),
      message: t('app.targets.deleteMessage', { name: row.name }),
      confirmLabel: t('app.rules.delete'),
      destructive: true,
    })
    if (!agreed) return
    try {
      await writes.remove(row.id)
      reload()
    } catch (err) {
      notice({ title: t('app.write.failedTitle'), message: errorText(err) })
    }
  }

  const menuOf = (row: TargetRow): readonly RowMenuItem[] => [
    ...(kinds.data === undefined
      ? []
      : [
          {
            id: 'edit',
            label: t('app.edit'),
            icon: 'pencil',
            destructive: false,
            onPress: () => {
              const target = instanceOf(row)
              if (target !== undefined) setEditing({ target })
            },
          },
        ]),
    {
      id: 'test',
      label: t('app.targets.test'),
      icon: 'bell',
      destructive: false,
      onPress: () => void test(row),
    },
    {
      id: 'delete',
      label: t('app.rules.delete'),
      icon: 'trash',
      destructive: true,
      onPress: () => void remove(row),
    },
  ]

  const columns: readonly KitColumn<TargetRow>[] = [
    { id: 'name', label: labels.name, mobile: 'primary', width: 'flex' },
    {
      id: 'on',
      label: labels.on,
      mobile: 'keep',
      width: 72,
      headerIcon: 'power',
      cell: (row) => (
        <Switch
          value={row.enabled}
          accessibilityLabel={t('app.rules.enabled')}
          onValueChange={(next) => setEnabled(row, next)}
          trackColor={{ true: colors.primary, false: colors.border }}
        />
      ),
    },
    { id: 'kind', label: labels.kind, mobile: 'detail', width: 180 },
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

  const canCreate = kinds.data !== undefined && kinds.data.length > 0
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
          error={{ message: notifiers.error ?? '', onRetry: reload }}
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
              control={{
                kind: 'switch',
                value: row.enabled,
                label: t('app.rules.enabled'),
                onChange: (next: boolean) => setEnabled(row, next),
              }}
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
          kinds={kinds.data}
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
