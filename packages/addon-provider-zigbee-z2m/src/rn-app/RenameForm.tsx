/**
 * RenameForm — one node's name: a text field, the "also in <external system>" toggle when the network
 * offers a mirror (on by default), and one Save. Used by the pairing cards and by the node sheet.
 */
import React, { useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import type { MeshFeatures } from '@dominevo/types'
import { ToggleRow, useKitTheme, useNotice } from '@dominevo/viewer-kit'
import type { MeshApi } from './mesh-client.js'
import { renameReady } from './mesh-model.js'
import { errorText } from './use-mesh.js'
import { ActionButton } from './Z2mUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './z2m-tokens.js'
import { useZ2mT } from './use-z2m-t.js'

export interface RenameFormProps {
  readonly api: MeshApi
  readonly networkId: string
  readonly nodeKey: string
  /** The name the node has now. */
  readonly currentName: string
  readonly features: MeshFeatures
  readonly onRenamed: () => void
}

export function RenameForm({
  api,
  networkId,
  nodeKey,
  currentName,
  features,
  onRenamed,
}: RenameFormProps): React.JSX.Element | null {
  const t = useZ2mT()
  const { colors } = useKitTheme()
  const notice = useNotice()
  const [draft, setDraft] = useState(currentName)
  const [alsoExternal, setAlsoExternal] = useState(true)
  const [busy, setBusy] = useState(false)
  const mirror = features.externalRename

  if (features.supportsRename !== true) return null

  // save-discard: a one-shot button on a live network (Save), not a settings draft
  const save = (): void => {
    setBusy(true)
    api.renameNode(networkId, nodeKey, draft.trim(), mirror !== undefined && alsoExternal).then(
      (result) => {
        setBusy(false)
        if (!result.renamed) {
          notice({
            title: t('z2m.rename.failedTitle'),
            message: result.error ?? t('z2m.rename.refused'),
          })
          return
        }
        onRenamed()
      },
      (err: unknown) => {
        setBusy(false)
        notice({ title: t('z2m.rename.failedTitle'), message: errorText(err) })
      },
    )
  }

  return (
    <View style={styles.form}>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        editable={!busy}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={t('z2m.rename.field')}
        placeholderTextColor={colors.foregroundSubtle}
        accessibilityLabel={t('z2m.rename.field')}
        style={[
          styles.input,
          {
            color: colors.foreground,
            borderColor: colors.border,
            backgroundColor: colors.background,
          },
        ]}
      />
      {mirror === undefined ? null : (
        <ToggleRow
          label={t('z2m.rename.alsoExternal', { label: mirror.label })}
          value={alsoExternal}
          onValueChange={setAlsoExternal}
          disabled={busy}
          last
        />
      )}
      <ActionButton
        label={t('z2m.rename.save')}
        icon="check"
        tone="primary"
        disabled={busy || !renameReady(draft, currentName)}
        onPress={save}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  form: { gap: SPACING.md },
  input: {
    minHeight: 40,
    paddingHorizontal: SPACING.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADIUS.lg,
    fontSize: TYPOGRAPHY.size.md,
  },
})
