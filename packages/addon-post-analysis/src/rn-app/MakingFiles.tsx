/**
 * MakingFiles — the files of an open notification the hub is still making (planning#1754), under its gallery: the
 * tile of a file with the loading look, its name, and that it is not lost. Each becomes a file of the gallery when it is there.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import { attachmentName, type InboxAttachment } from './inbox-attachments.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

/** The size of a file in the gallery's strip. */
const TILE = { width: 84, height: 56 } as const

export function MakingFiles({
  files,
}: {
  readonly files: readonly InboxAttachment[]
}): React.JSX.Element | null {
  const { colors } = useKitTheme()
  const t = useNcT()
  if (files.length === 0) return null
  return (
    <View style={styles.list}>
      {files.map((file) => (
        <View key={file.id} style={styles.row} testID={`nc-making-${file.id}`}>
          <View style={styles.tile}>
            <SkeletonBox />
          </View>
          <View style={styles.words}>
            <Text style={[styles.name, { color: colors.foreground }]}>
              {attachmentName(file, t)}
            </Text>
            <Text style={[styles.state, { color: colors.foregroundMuted }]}>
              {t('app.activity.gallery.reason.making')}
            </Text>
          </View>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  list: { gap: SPACING.md, marginTop: SPACING.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  tile: { ...TILE, borderRadius: RADIUS.md, overflow: 'hidden' },
  words: { flex: 1, gap: SPACING.xs },
  name: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.bold },
  state: { fontSize: TYPOGRAPHY.size.sm },
})
