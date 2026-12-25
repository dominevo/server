/**
 * FileEditor — a text being edited: one field, and one Save and one Discard under it. Nothing is written until Save.
 * When the file changed on the machine meanwhile nothing is written either: the person chooses.
 */
import React, { memo, useState, useSyncExternalStore } from 'react'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { ActionSheet, Icon, SaveDiscardBar, useConfirm, useKitTheme } from '@dominevo/viewer-kit'
import type { ActionSheetAction } from '@dominevo/viewer-kit'
import {
  isDirty,
  isUncertain,
  type EditConflict,
  type EditStore,
  type ReadyEdit,
} from './edit-store.js'
import {
  conflictChoices,
  lostAccessKey,
  savedWhen,
  saveLineKey,
  whenKey,
  type ConflictChoice,
} from './edit-words.js'
import { FileFailed, FileSkeleton, type FilePageProps } from './FileFrame.js'
import type { Translate } from './i18n/index.js'
import { ICON, RADIUS, SPACING, TYPOGRAPHY } from './net-tokens.js'
import { copyName } from './net-uploads.js'
import { ActionButton, PushedFrame } from './NetUi.js'
import { useNetLanguage, useNetT } from './use-net-t.js'

/** Refusals that opening the same file again cannot change. */
const FINAL: ReadonlySet<string | null> = new Set(['not-text', 'too-large', 'read-only'])

/**
 * The field owns what is typed and tells the store: it is drawn again only when the text is replaced from outside
 * (`key`), so a long text is not sent back to it at every letter.
 */
const DraftField = memo(
  function DraftField({
    label,
    text,
    store,
  }: {
    readonly label: string
    readonly text: string
    readonly store: EditStore
  }): React.JSX.Element {
    const { colors } = useKitTheme()
    const [first] = useState(text)
    return (
      <TextInput
        defaultValue={first}
        onChangeText={store.write}
        multiline
        accessibilityLabel={label}
        autoCapitalize="none"
        // Neither this nor any other property stops an iPhone from curling quotes: Save asks about them (`edit-marks`).
        autoCorrect={false}
        spellCheck={false}
        smartInsertDelete={false}
        testID="net-edit-field"
        style={[
          styles.field,
          {
            color: colors.foreground,
            backgroundColor: colors.surface,
            borderColor: colors.primary,
          },
        ]}
      />
    )
  },
  (before, after) => before.store === after.store && before.label === after.label,
)

function NoteLine({ text }: { readonly text: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.note}>
      <Icon name="info" size={ICON.sm} color={colors.foregroundMuted} />
      <Text selectable style={[styles.noteText, { color: colors.foregroundMuted }]}>
        {text}
      </Text>
    </View>
  )
}

interface ConflictWords {
  readonly name: string
  readonly conflict: EditConflict
  readonly language: string
  readonly t: Translate
}

function conflictEntry(
  choice: ConflictChoice,
  { name, conflict, language, t }: ConflictWords,
): Omit<ActionSheetAction, 'id' | 'onPress'> {
  const { current } = conflict
  const when = current === null ? null : savedWhen(current, Date.now(), language)
  const hint = current === null ? 'net.conflict.copyGoneHint' : 'net.conflict.copyHint'
  switch (choice) {
    case 'copy':
      return { label: t('net.conflict.copy'), description: t(hint, { copy: copyName(name, 1) }) }
    case 'create':
      return { label: t('net.conflict.create'), description: t('net.conflict.createHint') }
    case 'reload':
      return {
        label: t('net.conflict.reload'),
        description: t(whenKey('reloadHint', when), { when: when?.text ?? '' }),
      }
    case 'overwrite':
      return {
        label: t('net.conflict.overwrite'),
        description: t('net.conflict.overwriteHint'),
        tone: 'danger',
      }
  }
}

/** The sheet of choices, and the question before writing over the other version. */
function ConflictSheet({
  store,
  state,
}: {
  readonly store: EditStore
  readonly state: ReadyEdit
}): React.JSX.Element | null {
  const t = useNetT()
  const language = useNetLanguage()
  const confirm = useConfirm()
  const [asking, setAsking] = useState(false)
  const { conflict, target } = state
  if (ActionSheet === undefined) return null

  const overwrite = async (current: EditConflict['current']): Promise<void> => {
    if (current === null) return
    setAsking(true)
    const when = savedWhen(current, Date.now(), language)
    const ok = await confirm({
      title: t('net.conflict.overwriteTitle', { name: target.name }),
      message: t(whenKey('overwriteMessage', when), { when: when?.text ?? '' }),
      confirmLabel: t('net.conflict.overwrite'),
      destructive: true,
    })
    if (ok) void store.overwrite()
    else store.dismissConflict()
    setAsking(false)
  }
  const run = (choice: ConflictChoice): void => {
    switch (choice) {
      case 'copy':
        return void store.saveCopy()
      case 'create':
        return void store.createAgain()
      case 'reload':
        return void store.load()
      case 'overwrite':
        return void overwrite(conflict?.current ?? null)
    }
  }
  const gone = conflict !== null && conflict.current === null
  return (
    <ActionSheet
      visible={conflict !== null && !asking}
      title={t(gone ? 'net.conflict.goneTitle' : 'net.conflict.title', { name: target.name })}
      actions={
        conflict === null
          ? []
          : conflictChoices(conflict).map((id) => ({
              id,
              ...conflictEntry(id, { name: target.name, conflict, language, t }),
              onPress: () => run(id),
            }))
      }
      onClose={store.dismissConflict}
      testID="net-edit-conflict"
    />
  )
}

function Notes({
  store,
  state,
}: {
  readonly store: EditStore
  readonly state: ReadyEdit
}): React.JSX.Element | null {
  const t = useNetT()
  const { note, write, busy, reading } = state
  const uncertain = isUncertain(state)
  const lines = [
    note === null || note.lostAccess === null ? null : t(lostAccessKey(note.lostAccess)),
    note === null || note.leftover === null
      ? null
      : t('net.edit.leftover', { path: note.leftover }),
    uncertain ? t('net.edit.note.uncertain') : null,
    write === 'denied' ? t('net.edit.note.denied') : null,
  ].filter((line): line is string => line !== null)
  if (lines.length === 0) return null
  return (
    <View style={styles.notes}>
      {lines.map((line) => (
        <NoteLine key={line} text={line} />
      ))}
      {write === 'denied' || uncertain ? (
        <ActionButton
          label={t('net.edit.saveCopy')}
          disabled={busy && !reading}
          onPress={() => void store.saveCopy()}
        />
      ) : null}
    </View>
  )
}

function ReadyEditor({
  store,
  state,
}: {
  readonly store: EditStore
  readonly state: ReadyEdit
}): React.JSX.Element {
  const t = useNetT()
  return (
    <View style={styles.page}>
      <DraftField
        key={state.epoch}
        label={t('net.edit.field', { name: state.target.name })}
        text={state.draft}
        store={store}
      />
      <Notes store={store} state={state} />
      {SaveDiscardBar === undefined ? null : (
        <SaveDiscardBar
          onSave={() => void store.save()}
          onDiscard={store.discard}
          message={t(saveLineKey(state))}
          dirty={isDirty(state) || isUncertain(state)}
          saving={state.busy}
          testID="net-edit-bar"
        />
      )}
      <ConflictSheet store={store} state={state} />
    </View>
  )
}

export function FileEditor({
  files,
  file,
  belowBar,
  store,
}: FilePageProps & { readonly store: EditStore }): React.JSX.Element {
  const t = useNetT()
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  return (
    <PushedFrame
      title={state.target.name}
      subtitle={t('net.edit.subtitle', { host: file.hostLabel })}
      onClose={files.back}
      belowBar={belowBar}
      fill
      testID="net-edit-file"
    >
      {state.phase === 'opening' ? (
        <FileSkeleton />
      ) : state.phase === 'refused' ? (
        <FileFailed
          reason={state.reason}
          detail={state.detail}
          {...(FINAL.has(state.reason) ? {} : { onRetry: () => void store.load() })}
        />
      ) : (
        <ReadyEditor store={store} state={state} />
      )}
    </PushedFrame>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: SPACING.xl, gap: SPACING.lg },
  field: {
    flex: 1,
    padding: SPACING.lg,
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    fontFamily: 'monospace',
    fontSize: TYPOGRAPHY.size.sm,
    lineHeight: 18,
    textAlignVertical: 'top',
  },
  notes: { gap: SPACING.md },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.md },
  noteText: { flex: 1, fontSize: TYPOGRAPHY.size.sm },
})
