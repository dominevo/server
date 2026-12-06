/**
 * RuleEditorHost — opens a rule as a pushed full screen: the editor of its family (event, timelapse,
 * digest), or, for a shared rule that reaches a non-admin, a read-only screen whose only controls are the
 * "Notify me on <target>" switches. Delete and Duplicate sit in the toolbar's overflow and are the table's
 * own row actions (`useRuleRowActions`), not a second copy.
 */
import React, { useMemo, useState } from 'react'
import { Section, type KitHeaderAction } from '@dominevo/viewer-kit'
import type { NcTargetInstance } from './nc-model.js'
import { EditorChromeContext, PushedFrame, type EditorChrome } from './PushedFrame.js'
import { RuleEditorScreen } from './editor/RuleEditorScreen.js'
import { SummaryEditorScreen } from './editor/SummaryEditorScreen.js'
import { TimelapseEditorScreen } from './editor/TimelapseEditorScreen.js'
import { editorAccess } from './rule-editor-access.js'
import { kindLabelKey, type RuleRow } from './rules-table.js'
import {
  applyNotify,
  notifyState,
  onSaved,
  openSession,
  runManage,
  type EditingRule,
} from './rule-editor-session.js'
export type { EditingRule } from './rule-editor-session.js'
import { Muted } from './NcUi.js'
import { useRuleRowActions } from './use-rule-row-actions.js'
import { useNcT } from './use-nc-t.js'

export function RuleEditorHost({
  editing,
  row: liveRow,
  notifiers,
  onClose,
  onChanged,
}: {
  readonly editing: EditingRule
  /** The table's CURRENT row of a stored rule (absent for a new rule): it only refreshes the switches. */
  readonly row: RuleRow | undefined
  readonly notifiers: readonly NcTargetInstance[]
  readonly onClose: () => void
  /** A write landed: the caller reloads its rules. */
  readonly onChanged: () => void
}): React.JSX.Element {
  const t = useNcT()
  const rowActions = useRuleRowActions(onChanged)
  // The row and the screen are chosen once, when the editor opens; a reload never re-chooses them.
  const [session] = useState(() => openSession(editing, liveRow))
  // The switch the person flipped, shown at once; put back when the hub refuses.
  const [held, setHeld] = useState<Readonly<Record<string, boolean>>>({})
  const row = session.row
  const access = editorAccess(row)
  const notify = notifyState(session, liveRow, held)

  const chrome = useMemo((): EditorChrome => {
    const actions: readonly KitHeaderAction[] =
      row === undefined || !access.canManage
        ? []
        : [
            {
              id: 'duplicate',
              icon: 'copy',
              label: t('app.rules.duplicate'),
              onPress: () => void runManage(() => rowActions.duplicate(row), { onClose }),
            },
            {
              id: 'delete',
              icon: 'trash',
              label: t('app.rules.delete'),
              onPress: () => void runManage(() => rowActions.remove(row), { onClose }),
            },
          ]
    return {
      actions,
      notify: notify.map((n) => ({
        ...n,
        name: notifiers.find((x) => x.id === n.targetId)?.name ?? t('app.rules.targetOther'),
      })),
      onNotify: (targetId, enabled) => {
        if (row === undefined) return
        void applyNotify(targetId, enabled, (id, next) => rowActions.toggleNotify(row, id, next), {
          hold: (id, value) => setHeld((h) => ({ ...h, [id]: value })),
          release: (id) => setHeld((h) => withoutKey(h, id)),
        })
      },
    }
  }, [row, access.canManage, notify, notifiers, rowActions, onClose, t])

  const body =
    session.screen === 'shared' && row !== undefined ? (
      <SharedRuleScreen row={row} onClose={onClose} />
    ) : (
      <EditorOfFamily
        editing={session.editing}
        onClose={onClose}
        onSaved={() => onSaved({ onClose, onChanged })}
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
  return (
    <PushedFrame
      title={row.name}
      subtitle={t(kindLabelKey(row.kind))}
      testID="nc-rule-shared"
      onClose={onClose}
    >
      <Section title={t('app.rules.editor.sharedTitle')}>
        <Muted text={t('app.rules.editor.sharedReadOnly')} />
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
