/**
 * RulesTab — the rules a person can see: their own (editable) and the global ones (read-only, the server's
 * verdict). Each row has an enabled switch and, for the person's own notifiers, an opt-out switch. Both are
 * instant per-row switches, as in the viewer they replace; the full edit goes through the editor's Save /
 * Discard. Delete asks first.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import {
  filterRules,
  isOptedOut,
  NcRulesAnswerSchema,
  type NcRulesAnswer,
  NcAnySchema,
  NcSuccessSchema,
  ownTargetsOf,
  sortRules,
  type NcRuleFilter,
  type NcTargetInstance,
  type NcViewerRule,
} from './nc-model.js'
import { useNcAction, useNcConfirmedWrite, useNcSend, type NcData } from './nc-api.js'
import {
  ActionButton,
  Block,
  BlockSkeleton,
  CardRow,
  Chip,
  Muted,
  Pill,
  Primary,
  ReadWarning,
  SearchField,
  SectionRoot,
} from './NcUi.js'
import { RuleEditorScreen } from './editor/RuleEditorScreen.js'
import { FamilyRulesTab } from './FamilyRulesTab.js'
import {
  NC_VIEWER_FAMILY_SECTIONS,
  sectionLabelKey,
  type NcViewerFamilySection,
} from './form/rule-sections.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const NO_INPUT = {}
const FILTERS: readonly NcRuleFilter[] = ['all', 'mine', 'shared']

/** The rule being edited: a stored id, or `new` (the editor opens on its kind picker). */
type Editing = { readonly ruleId: string } | null

/** The strip: the event rules, or one of the two separate families. */
type RuleKind = 'rules' | NcViewerFamilySection
const RULE_KINDS: readonly RuleKind[] = ['rules', ...NC_VIEWER_FAMILY_SECTIONS]

export function RulesTab({
  notifiers,
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
}): React.JSX.Element {
  const t = useNcT()
  const [kind, setKind] = useState<RuleKind>('rules')
  const [familyEditing, setFamilyEditing] = useState<string | null>(null)
  const rules = useNcAction('nc.listRules', NO_INPUT, NcRulesAnswerSchema)
  const [editing, setEditing] = useState<Editing>(null)
  const list = rules.data?.rules
  const eventsKind = kind === 'rules'
  return (
    <SectionRoot
      title={t('app.sections.rules')}
      subtitle={
        eventsKind && list !== undefined
          ? t('app.rules.subtitle', {
              count: list.length,
              off: list.filter((r) => !r.enabled).length,
            })
          : undefined
      }
      actions={
        eventsKind && list !== undefined
          ? [
              {
                id: 'new',
                icon: 'plus',
                label: t('app.rules.new'),
                onPress: () => setEditing({ ruleId: 'new' }),
              },
            ]
          : []
      }
    >
      <View style={styles.stack}>
        <View style={styles.chips} accessibilityLabel={t('app.rules.sectionStrip')}>
          {RULE_KINDS.map((id) => (
            <Chip
              key={id}
              label={id === 'rules' ? t('app.rules.kindEvents') : t(sectionLabelKey(id))}
              selected={kind === id}
              onPress={() => {
                setFamilyEditing(null)
                setKind(id)
              }}
            />
          ))}
        </View>
        {kind === 'rules' ? (
          <EventRules notifiers={notifiers} rules={rules} editing={editing} onEdit={setEditing} />
        ) : (
          <FamilyRulesTab family={kind} editing={familyEditing} onEdit={setFamilyEditing} />
        )}
      </View>
    </SectionRoot>
  )
}

function EventRules({
  notifiers,
  rules,
  editing,
  onEdit: setEditing,
}: {
  readonly notifiers: NcData<readonly NcTargetInstance[]>
  readonly rules: NcData<NcRulesAnswer>
  readonly editing: Editing
  readonly onEdit: (editing: Editing) => void
}): React.JSX.Element {
  const t = useNcT()
  const send = useNcSend()
  const write = useNcConfirmedWrite()
  const [filter, setFilter] = useState<NcRuleFilter>('all')
  const [query, setQuery] = useState('')

  const ownIds = useMemo(() => (notifiers.data ?? []).map((n) => n.id), [notifiers.data])
  const shown = useMemo(
    () => sortRules(filterRules(rules.data?.rules ?? [], filter, query)),
    [rules.data, filter, query],
  )

  if (rules.error !== null) {
    return (
      <ReadWarning title={t('app.rules.loadFailed')} message={rules.error} onRetry={rules.reload} />
    )
  }
  if (rules.data === undefined) return <BlockSkeleton />

  // save-discard: instant per-rule switch, parity with the viewer screen it replaces (planning#675)
  const setEnabled = async (rule: NcViewerRule, enabled: boolean): Promise<void> => {
    await send('nc.updateRule', { ruleId: rule.id, patch: { enabled } }, NcAnySchema)
    rules.reload()
  }
  // save-discard: instant per-user opt-out of one own notifier, parity with the viewer (planning#675)
  const setTargetEnabled = async (
    rule: NcViewerRule,
    targetId: string,
    enabled: boolean,
  ): Promise<void> => {
    await send('nc.setRuleTargetEnabled', { ruleId: rule.id, targetId, enabled }, NcSuccessSchema)
    rules.reload()
  }
  const remove = async (rule: NcViewerRule): Promise<void> => {
    const done = await write({
      action: 'nc.deleteRule',
      input: { ruleId: rule.id },
      schema: NcSuccessSchema,
      title: t('app.rules.deleteTitle'),
      message: t('app.rules.deleteMessage', { name: rule.name }),
      confirmLabel: t('app.rules.delete'),
      destructive: true,
    })
    if (done !== null) rules.reload()
  }

  return (
    <View style={styles.stack}>
      <SearchField value={query} onChangeText={setQuery} placeholder={t('app.rules.search')} />
      <View style={styles.chips}>
        {FILTERS.map((id) => (
          <Chip
            key={id}
            label={t(`app.rules.filter.${id}`)}
            selected={filter === id}
            onPress={() => setFilter(id)}
          />
        ))}
      </View>

      {shown.length === 0 ? (
        <Muted text={t(rules.data.rules.length === 0 ? 'app.rules.none' : 'app.rules.noMatch')} />
      ) : (
        shown.map((rule) => (
          <RuleCard
            key={rule.id}
            rule={rule}
            ownIds={ownIds}
            notifiers={notifiers.data ?? []}
            onSetEnabled={(enabled) => void setEnabled(rule, enabled)}
            onSetTarget={(targetId, enabled) => void setTargetEnabled(rule, targetId, enabled)}
            onEdit={() => setEditing({ ruleId: rule.id })}
            onDelete={() => void remove(rule)}
          />
        ))
      )}

      {editing === null ? null : (
        <RuleEditorScreen
          ruleId={editing.ruleId}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            rules.reload()
          }}
        />
      )}
    </View>
  )
}

function RuleCard({
  rule,
  ownIds,
  notifiers,
  onSetEnabled,
  onSetTarget,
  onEdit,
  onDelete,
}: {
  readonly rule: NcViewerRule
  readonly ownIds: readonly string[]
  readonly notifiers: readonly NcTargetInstance[]
  readonly onSetEnabled: (enabled: boolean) => void
  readonly onSetTarget: (targetId: string, enabled: boolean) => void
  readonly onEdit: () => void
  readonly onDelete: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const own = ownTargetsOf(rule, ownIds)
  return (
    <Block
      title={rule.name}
      action={rule.readOnly ? <Pill label={t('app.rules.shared')} tone="info" /> : undefined}
    >
      <CardRow first>
        <View style={styles.grow}>
          <Primary text={rule.enabled ? t('app.rules.on') : t('app.rules.off')} />
          <Text style={[styles.meta, { color: colors.foregroundSubtle }]}>
            {t('app.rules.summary', {
              cameras: rule.conditions.devices?.length ?? 0,
              classes: rule.conditions.classes?.length ?? 0,
            })}
          </Text>
        </View>
      </CardRow>
      {rule.readOnly ? null : (
        <ToggleRow
          label={t('app.rules.enabled')}
          value={rule.enabled}
          onValueChange={onSetEnabled}
          last
        />
      )}
      {own.map((targetId) => (
        <ToggleRow
          key={targetId}
          label={t('app.rules.notifyMe', {
            name: notifiers.find((n) => n.id === targetId)?.name ?? targetId,
          })}
          value={!isOptedOut(rule, targetId)}
          onValueChange={(enabled) => onSetTarget(targetId, enabled)}
          last
        />
      ))}
      {rule.readOnly ? null : (
        <CardRow>
          <ActionButton label={t('app.edit')} icon="pencil" onPress={onEdit} />
          <ActionButton
            label={t('app.rules.delete')}
            icon="trash"
            tone="danger"
            onPress={onDelete}
          />
        </CardRow>
      )}
    </Block>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING.xl },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  grow: { flex: 1, gap: SPACING.sm },
  meta: { fontSize: TYPOGRAPHY.size.sm },
})
