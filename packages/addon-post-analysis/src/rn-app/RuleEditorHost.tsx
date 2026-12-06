/**
 * RuleEditorHost — opens a rule as a pushed full screen: the editor of its family (event, timelapse,
 * digest), or, for a shared rule that reaches a non-admin, a read-only screen whose only controls are the
 * "Notify me on <target>" switches. Delete and Duplicate sit in the toolbar's overflow and are the table's
 * own row actions (`useRuleRowActions`), not a second copy.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Section, useKitTheme, type KitHeaderAction } from '@dominevo/viewer-kit'
import type { NcTargetInstance } from './nc-model.js'
import { EditorChromeContext, PushedFrame, type EditorChrome } from './PushedFrame.js'
import { RuleEditorScreen } from './editor/RuleEditorScreen.js'
import { SummaryEditorScreen } from './editor/SummaryEditorScreen.js'
import { TimelapseEditorScreen } from './editor/TimelapseEditorScreen.js'
import { editorAccess } from './rule-editor-access.js'
import { isNotifyMeRow, kindLabelKey, type RuleFamily, type RuleRow } from './rules-table.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useRuleRowActions } from './use-rule-row-actions.js'
import { useNcT } from './use-nc-t.js'

/** The rule being edited: its family and id (`new` / the family's new id opens the editor on a blank rule). */
export interface EditingRule {
  readonly family: RuleFamily
  readonly ruleId: string
}

export function RuleEditorHost({
  editing,
  row,
  notifiers,
  onClose,
  onChanged,
}: {
  readonly editing: EditingRule
  /** The table row of a stored rule; absent for a new rule. */
  readonly row: RuleRow | undefined
  readonly notifiers: readonly NcTargetInstance[]
  readonly onClose: () => void
  /** A write landed: the caller reloads its rules. */
  readonly onChanged: () => void
}): React.JSX.Element {
  const t = useNcT()
  const rowActions = useRuleRowActions(onChanged)
  const access = editorAccess(row)
  // The switch the person flipped, shown at once; put back when the hub refuses.
  const [optimistic, setOptimistic] = useState<Readonly<Record<string, boolean>>>({})

  const chrome = useMemo((): EditorChrome => {
    const actions: readonly KitHeaderAction[] =
      row === undefined || !access.canManage
        ? []
        : [
            {
              id: 'duplicate',
              icon: 'copy',
              label: t('app.rules.duplicate'),
              onPress: () => void rowActions.duplicate(row).then((ok) => ok && onClose()),
            },
            {
              id: 'delete',
              icon: 'trash',
              label: t('app.rules.delete'),
              onPress: () => void rowActions.remove(row).then((ok) => ok && onClose()),
            },
          ]
    return {
      actions,
      notify: access.notify.map((n) => ({
        ...n,
        enabled: optimistic[n.targetId] ?? n.enabled,
        name: notifiers.find((x) => x.id === n.targetId)?.name ?? t('app.rules.targetOther'),
      })),
      onNotify: (targetId, enabled) => {
        if (row === undefined) return
        setOptimistic((held) => ({ ...held, [targetId]: enabled }))
        void rowActions.toggleNotify(row, targetId, enabled).then((ok) => {
          if (!ok) setOptimistic((held) => withoutKey(held, targetId))
        })
      },
    }
  }, [row, access.canManage, access.notify, optimistic, notifiers, rowActions, onClose, t])

  const body =
    row !== undefined && isNotifyMeRow(row) ? (
      <SharedRuleScreen row={row} onClose={onClose} />
    ) : (
      <EditorOfFamily
        editing={editing}
        onClose={onClose}
        onSaved={() => {
          onChanged()
          onClose()
        }}
      />
    )
  return <EditorChromeContext.Provider value={chrome}>{body}</EditorChromeContext.Provider>
}

function EditorOfFamily({
  editing,
  onClose,
  onSaved,
}: {
  readonly editing: EditingRule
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

/** A shared rule a non-admin cannot change: its name and kind, and the notifier switches the frame draws. */
function SharedRuleScreen({
  row,
  onClose,
}: {
  readonly row: RuleRow
  readonly onClose: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  return (
    <PushedFrame
      title={row.name}
      subtitle={t(kindLabelKey(row.kind))}
      testID="nc-rule-shared"
      onClose={onClose}
    >
      <Section title={t('app.rules.editor.sharedTitle')}>
        <View style={styles.note}>
          <Text
            style={{
              color: colors.foregroundSubtle,
              fontSize: TYPOGRAPHY.size.md,
            }}
          >
            {t('app.rules.editor.sharedReadOnly')}
          </Text>
        </View>
      </Section>
    </PushedFrame>
  )
}

function withoutKey(
  held: Readonly<Record<string, boolean>>,
  key: string,
): Readonly<Record<string, boolean>> {
  return Object.fromEntries(Object.entries(held).filter(([k]) => k !== key))
}

const styles = StyleSheet.create({
  note: { padding: SPACING.lg },
})
