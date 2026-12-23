/**
 * ActivityEntrySheet — the entry detail on a phone: the sheet a tap on a card or a row opens, and
 * `ActivityDetailPane`, the same detail filling the right pane of a wide screen. While the viewer is open
 * the sheet is not drawn, so two modals never stack; the pane has no modal of its own.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { Muted } from './NcUi.js'
import { SheetFrame } from './SheetFrame.js'
import { ActivityDetailBody, type ActivityEntryNames } from './ActivityDetailBody.js'
import { ActivityEntryMenu, useEntryView } from './ActivityEntryMenu.js'
import { ActivityViewer } from './ActivityViewer.js'
import type { ActivityItem } from './activity-model.js'
import { useEntryActions } from './use-entry-actions.js'
import { SPACING } from './nc-tokens.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

export { fileKindText, type ActivityEntryNames } from './ActivityDetailBody.js'

interface EntryProps {
  readonly item: ActivityItem
  readonly names: ActivityEntryNames
  readonly isAdmin: boolean
  /** A file was deleted: the timeline reads again. */
  readonly onChanged: () => void
  /** A file of this entry was deleted: its confirmation is dropped. */
  readonly onFileRemoved: (id: string) => void
  /** Asks again the files whose confirmation failed. */
  readonly onRecheck: () => void
  readonly onClose: () => void
}

export function ActivityEntrySheet({
  item,
  names,
  isAdmin,
  onClose,
  onChanged,
  onFileRemoved,
  onRecheck,
}: EntryProps): React.JSX.Element {
  const language = useNcLanguage()
  const actions = useEntryActions(item, { onChanged, onFileRemoved, onRecheck }, onClose)
  const view = useEntryView()
  if (actions.viewing !== null) {
    return <ActivityViewer item={item} names={names} isAdmin={isAdmin} actions={actions} />
  }
  return (
    <SheetFrame
      title={names.title}
      subtitle={new Date(item.atMs).toLocaleString(language)}
      testID="nc-activity-entry"
      onClose={onClose}
      headerActions={<ActivityEntryMenu item={item} names={names} view={view} />}
    >
      <ActivityDetailBody
        item={item}
        names={names}
        actions={actions}
        view={view}
        isAdmin={isAdmin}
        head={false}
      />
    </SheetFrame>
  )
}

/** The detail beside the list (wide screens): the body and its viewer, with no frame of its own. */
export function ActivityDetailPane({
  item,
  names,
  isAdmin,
  onChanged,
  onFileRemoved,
  onRecheck,
  onClose,
}: EntryProps): React.JSX.Element {
  const actions = useEntryActions(item, { onChanged, onFileRemoved, onRecheck }, onClose)
  const view = useEntryView()
  return (
    <View style={styles.pane} testID="nc-activity-pane">
      <ActivityDetailBody
        item={item}
        names={names}
        actions={actions}
        view={view}
        isAdmin={isAdmin}
      />
      <ActivityViewer item={item} names={names} isAdmin={isAdmin} actions={actions} />
    </View>
  )
}

/** The pane before anything is selected. */
export function ActivityPaneHint(): React.JSX.Element {
  const t = useNcT()
  return (
    <View style={styles.hint}>
      <Muted text={t('app.activity.paneHint')} />
    </View>
  )
}

const styles = StyleSheet.create({
  pane: { padding: SPACING.xl },
  hint: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: SPACING.xl },
})
