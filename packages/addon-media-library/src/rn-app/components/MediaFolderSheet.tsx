/**
 * MediaFolderSheet — the new folder of a title: which library folder, and the name of the folder in
 * it (the title's own proposed), or one of the folders it already holds.
 */
import React, { useState } from 'react'
import { ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { MediaMoveTargets } from '@dominevo/types'
import { Section, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { formatBytes } from '../media-files.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import { MediaPrimaryButton } from './MediaPrimaryButton.js'
import { MediaValueRow } from './MediaValueRow.js'

export interface PickedFolder {
  readonly folderId: string
  readonly name: string
}

export interface MediaFolderSheetProps {
  readonly targets: MediaMoveTargets
  readonly picked: PickedFolder | null
  readonly onClose: () => void
  readonly onPick: (picked: PickedFolder) => void
}

export function MediaFolderSheet({
  targets,
  picked,
  onClose,
  onPick,
}: MediaFolderSheetProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const [folderId, setFolderId] = useState(
    picked?.folderId ??
      targets.folders.find((folder) => !folder.current)?.id ??
      targets.folders[0]?.id ??
      '',
  )
  const [name, setName] = useState(picked?.name ?? targets.suggestedName)
  const folder = targets.folders.find((entry) => entry.id === folderId)
  const existing = folder?.existing ?? []
  const factsOf = (entry: MediaMoveTargets['folders'][number]): string =>
    [
      entry.freeBytes === null
        ? t('media.files.freeUnknown')
        : t('media.files.free', { size: formatBytes(entry.freeBytes, locale) }),
      ...(entry.sameDisk ? [t('media.files.folderPage.sameDisk')] : []),
      ...(entry.current ? [t('media.files.folderPage.current')] : []),
    ].join(' · ')

  return (
    <SheetModal
      visible
      onClose={onClose}
      testID="media-folder-sheet"
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.backgroundElevated, paddingBottom: insets.bottom + SPACING.lg },
      ]}
    >
      <SheetHeader title={t('media.files.folderPage.newFolder')} onClose={onClose} />
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        <Section title={t('media.files.folderPage.library')}>
          {targets.folders.map((entry, index) => (
            <MediaValueRow
              key={entry.id}
              testID={`media-folder-library-${entry.id}`}
              label={entry.path}
              line={factsOf(entry)}
              checked={entry.id === folderId}
              wrap
              onPress={() => setFolderId(entry.id)}
              last={index === targets.folders.length - 1}
            />
          ))}
        </Section>
        <View style={styles.field}>
          <TextInput
            testID="media-folder-name"
            value={name}
            onChangeText={setName}
            autoCorrect={false}
            accessibilityLabel={t('media.files.folderPage.name')}
            placeholder={t('media.files.folderPage.name')}
            placeholderTextColor={colors.foregroundSubtle}
            style={[
              styles.input,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                color: colors.foreground,
              },
            ]}
          />
        </View>
        {existing.length === 0 ? null : (
          <Section title={t('media.files.folderPage.existing')}>
            {existing.map((entry, index) => (
              <MediaValueRow
                key={entry}
                testID={`media-folder-existing-${entry}`}
                label={entry}
                line={null}
                checked={entry === name}
                wrap
                onPress={() => setName(entry)}
                last={index === existing.length - 1}
              />
            ))}
          </Section>
        )}
      </ScrollView>
      <MediaPrimaryButton
        icon="check"
        label={t('media.files.folderPage.pick')}
        disabled={folder === undefined || name.trim() === ''}
        testID="media-folder-pick"
        onPress={() => onPick({ folderId, name: name.trim() })}
      />
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: {
    maxHeight: '90%',
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
    paddingHorizontal: SPACING.xl,
  },
  scroll: { flexShrink: 1 },
  body: { paddingVertical: SPACING.md, gap: SPACING.xl },
  field: { gap: SPACING.md },
  input: {
    height: 44,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    fontSize: TYPOGRAPHY.size.md,
  },
})
