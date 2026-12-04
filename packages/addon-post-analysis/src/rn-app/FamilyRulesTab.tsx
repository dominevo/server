/**
 * FamilyRulesTab — the person's TIMELAPSE and SUMMARY (digest) rules: two rule families that live beside the
 * event rules, each with its own list and editor. The enabled switch is instant (the editor holds the rest
 * behind Save / Discard); delete asks first.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { ToggleRow, useKitTheme, useNotice } from '@dominevo/viewer-kit'

import { NcSuccessSchema } from './nc-model.js'
import { useNcConfirmedWrite, type NcData } from './nc-api.js'
import {
  ActionButton,
  Block,
  BlockSkeleton,
  CardRow,
  Muted,
  Pill,
  Primary,
  ReadWarning,
} from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'
import { familyDeleteCall, familyStatusKey, type FamilyKind } from './form/family-write.js'
import { sectionCreateKey, sectionEmptyKey } from './form/rule-sections.js'
import { useFamilyWrites, useNcSummaryRules, useNcTimelapseRules } from './editor/family-data.js'
import { SummaryEditorScreen } from './editor/SummaryEditorScreen.js'
import { TimelapseEditorScreen } from './editor/TimelapseEditorScreen.js'
import { NEW_SUMMARY_ID } from './form/summary-source.js'
import { NEW_TIMELAPSE_ID } from './form/timelapse-source.js'

/** What a card needs, whichever family it came from. */
interface FamilyRow {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly readOnly: boolean
  readonly cameras: number
  readonly generatedAt: number | undefined
}

export function FamilyRulesTab({
  family,
  editing,
  onEdit,
}: {
  readonly family: FamilyKind
  /** The rule being edited (an id or `new`), `null` = none. Held by the caller so the strip survives. */
  readonly editing: string | null
  readonly onEdit: (ruleId: string | null) => void
}): React.JSX.Element {
  return family === 'timelapse' ? (
    <TimelapseList editing={editing} onEdit={onEdit} />
  ) : (
    <SummaryList editing={editing} onEdit={onEdit} />
  )
}

interface ListProps {
  readonly editing: string | null
  readonly onEdit: (ruleId: string | null) => void
}

function TimelapseList({ editing, onEdit }: ListProps): React.JSX.Element {
  const rules = useNcTimelapseRules()
  const rows: readonly FamilyRow[] | undefined = rules.data?.map((rule) => ({
    id: rule.id,
    name: rule.name,
    enabled: rule.enabled,
    readOnly: rule.readOnly,
    cameras: rule.deviceIds.length,
    generatedAt: rule.lastGeneratedAt,
  }))
  return (
    <FamilyList family="timelapse" query={rules} rows={rows} canCreate onEdit={onEdit}>
      {editing === null ? null : (
        <TimelapseEditorScreen
          ruleId={editing}
          onClose={() => onEdit(null)}
          onSaved={() => {
            onEdit(null)
            rules.reload()
          }}
        />
      )}
    </FamilyList>
  )
}

function SummaryList({ editing, onEdit }: ListProps): React.JSX.Element {
  const rules = useNcSummaryRules()
  const rows: readonly FamilyRow[] | undefined = rules.data?.rules.map((rule) => ({
    id: rule.id,
    name: rule.name,
    enabled: rule.enabled,
    readOnly: rule.readOnly || rules.data?.canAuthor !== true,
    cameras: rule.deviceIds.length,
    generatedAt: rule.generatedAt,
  }))
  return (
    <FamilyList
      family="summary"
      query={rules}
      rows={rows}
      // An older hub (no `canAuthor`) refuses the write: no create button rather than a 403 after filling it in.
      canCreate={rules.data?.canAuthor === true}
      onEdit={onEdit}
    >
      {editing === null ? null : (
        <SummaryEditorScreen
          ruleId={editing}
          onClose={() => onEdit(null)}
          onSaved={() => {
            onEdit(null)
            rules.reload()
          }}
        />
      )}
    </FamilyList>
  )
}

function FamilyList<T>({
  family,
  query,
  rows,
  canCreate,
  onEdit,
  children,
}: {
  readonly family: FamilyKind
  readonly query: NcData<T>
  readonly rows: readonly FamilyRow[] | undefined
  readonly canCreate: boolean
  readonly onEdit: (ruleId: string | null) => void
  readonly children: React.ReactNode
}): React.JSX.Element {
  const t = useNcT()
  const writes = useFamilyWrites()
  const write = useNcConfirmedWrite()
  const notice = useNotice()

  // A failed list is an error, never an empty list.
  if (query.error !== null) {
    return (
      <ReadWarning title={t('app.rules.loadFailed')} message={query.error} onRetry={query.reload} />
    )
  }
  if (rows === undefined) return <BlockSkeleton />

  // save-discard: instant per-rule switch, parity with the viewer screen it replaces (planning#675)
  const setEnabled = (row: FamilyRow, enabled: boolean): void => {
    writes.setEnabled(family, row.id, enabled).then(
      () => query.reload(),
      (error: unknown) => {
        query.reload()
        notice({
          title: t('app.write.failedTitle'),
          message: error instanceof Error ? error.message : String(error),
        })
      },
    )
  }
  const remove = async (row: FamilyRow): Promise<void> => {
    const call = familyDeleteCall(family, row.id)
    const done = await write({
      action: call.action,
      input: call.input,
      schema: NcSuccessSchema,
      title: t('app.rules.deleteTitle'),
      message: t('app.rules.deleteMessage', { name: row.name }),
      confirmLabel: t('app.rules.delete'),
      destructive: true,
    })
    if (done !== null) query.reload()
  }

  return (
    <View style={styles.stack}>
      {canCreate ? (
        <ActionButton
          label={t(sectionCreateKey(family))}
          icon="plus"
          tone="primary"
          onPress={() => onEdit(family === 'timelapse' ? NEW_TIMELAPSE_ID : NEW_SUMMARY_ID)}
        />
      ) : null}
      {rows.length === 0 ? (
        <Muted text={t(sectionEmptyKey(family))} />
      ) : (
        rows.map((row) => (
          <FamilyCard
            key={row.id}
            row={row}
            onSetEnabled={(enabled) => setEnabled(row, enabled)}
            onEdit={() => onEdit(row.id)}
            onDelete={() => void remove(row)}
          />
        ))
      )}
      {children}
    </View>
  )
}

function FamilyCard({
  row,
  onSetEnabled,
  onEdit,
  onDelete,
}: {
  readonly row: FamilyRow
  readonly onSetEnabled: (enabled: boolean) => void
  readonly onEdit: () => void
  readonly onDelete: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const status = row.enabled
    ? t(familyStatusKey(row.generatedAt), {
        when: row.generatedAt === undefined ? '' : new Date(row.generatedAt).toLocaleString(),
      })
    : t('v2.nc.family.off')
  return (
    <Block
      title={row.name}
      action={row.readOnly ? <Pill label={t('app.rules.shared')} tone="info" /> : undefined}
    >
      <CardRow first>
        <View style={styles.grow}>
          <Primary text={t('v2.nc.family.cameras', { count: row.cameras })} />
          <Text style={[styles.meta, { color: colors.foregroundSubtle }]}>{status}</Text>
          {row.readOnly ? (
            <Text style={[styles.meta, { color: colors.foregroundSubtle }]}>
              {t('v2.nc.family.readOnly')}
            </Text>
          ) : null}
        </View>
      </CardRow>
      {row.readOnly ? null : (
        <ToggleRow
          label={t('app.rules.enabled')}
          value={row.enabled}
          onValueChange={onSetEnabled}
          last
        />
      )}
      <CardRow>
        <ActionButton
          label={t(row.readOnly ? 'app.rules.view' : 'app.edit')}
          icon="pencil"
          onPress={onEdit}
        />
        {row.readOnly ? null : (
          <ActionButton
            label={t('app.rules.delete')}
            icon="trash"
            tone="danger"
            onPress={onDelete}
          />
        )}
      </CardRow>
    </Block>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING.xl },
  grow: { flex: 1, gap: SPACING.sm },
  meta: { fontSize: TYPOGRAPHY.size.sm },
})
