/**
 * FamilyEditorFrame — the pushed screen both family editors (timelapse, digest) sit in: the title, the read-only
 * line, the refused-save banner, and the pinned Discard / Save bar.
 *
 * The draft is the caller's local state. Nothing is written until Save; Discard (or a confirmed close)
 * drops it. A leave over unsaved edits asks first, with the rule editor's own words.
 */
import { useConfirm, useKitTheme } from '@dominevo/viewer-kit'
import React, { useContext } from 'react'
import { Text, View } from 'react-native'

import { ActionButton, NcTabGuardContext } from '../NcUi.js'
import { draftGuard, useTabGuard } from '../nc-tab-guard.js'
import { PushedFrame } from '../PushedFrame.js'
import { SPACING, TYPOGRAPHY } from '../nc-tokens.js'
import { useNcT } from '../use-nc-t.js'
import type { SaveBlockReason } from '../form/save-gate.js'
import { RuleErrorBanner, SaveBlockedNotice } from './RuleFormFields.js'

export interface FamilyEditorFrameProps {
  readonly title: string
  readonly testID: string
  /** The server's verdict: shown, never saved. */
  readonly readOnly: boolean
  readonly dirty: boolean
  readonly saving: boolean
  readonly isNew: boolean
  readonly saveBlock: SaveBlockReason | undefined
  /** A hub refusal verbatim, or an app error already translated. */
  readonly error: string | null
  /** Drawn above the error (the prune banner). */
  readonly notice?: React.ReactNode
  readonly onSave: () => void
  readonly onClose: () => void
  readonly children: React.ReactNode
}

export function FamilyEditorFrame({
  title,
  testID,
  readOnly,
  dirty,
  saving,
  isNew,
  saveBlock,
  error,
  notice,
  onSave,
  onClose,
  children,
}: FamilyEditorFrameProps): React.JSX.Element {
  const t = useNcT()
  const confirm = useConfirm()
  const { colors } = useKitTheme()

  const mayLeave = draftGuard(
    () => dirty,
    () =>
      confirm({
        title: t('v2.nc.rules.editor.unsaved.title'),
        message: t('v2.nc.rules.editor.unsaved.body'),
        confirmLabel: t('v2.nc.rules.editor.unsaved.discard'),
        cancelLabel: t('v2.nc.rules.editor.unsaved.keep'),
        destructive: true,
      }),
  )
  // A link that reaches the open app leaves this editor too, so it asks the same question.
  useTabGuard(useContext(NcTabGuardContext), mayLeave)
  const leave = async (): Promise<void> => {
    if (await mayLeave()) onClose()
  }

  const footer = readOnly ? undefined : (
    <View style={{ gap: SPACING.md }}>
      <SaveBlockedNotice reason={saveBlock} />
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: SPACING.md }}>
        <ActionButton
          label={t('app.discard')}
          disabled={!dirty || saving}
          onPress={() => void leave()}
        />
        <ActionButton
          label={isNew ? t('v2.nc.rules.editor.create') : t('v2.nc.rules.editor.save')}
          tone="primary"
          disabled={saving || saveBlock !== undefined || !dirty}
          onPress={onSave}
        />
      </View>
    </View>
  )

  return (
    <PushedFrame
      title={title}
      testID={testID}
      onClose={() => void leave()}
      {...(footer === undefined ? {} : { footer })}
    >
      <View style={{ gap: SPACING.xl }}>
        {readOnly ? (
          <Text style={{ color: colors.foregroundSubtle, fontSize: TYPOGRAPHY.size.md }}>
            {t('v2.nc.rules.editor.readOnly')}
          </Text>
        ) : null}
        {notice}
        {error !== null ? <RuleErrorBanner message={error} /> : null}
        <View pointerEvents={readOnly ? 'none' : 'auto'}>{children}</View>
      </View>
    </PushedFrame>
  )
}
