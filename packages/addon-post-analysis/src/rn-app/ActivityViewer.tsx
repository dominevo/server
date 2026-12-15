/**
 * ActivityViewer — the host's `MediaViewer` for one file (or a ready recording export) of an entry:
 * download in its top bar, delete for whoever may try it.
 */
import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Icon, MediaViewer, useAuthHeaders, useHubUrl, useKitTheme, useNotice, type ViewerMedia } from '@dominevo/viewer-kit'
import { fileNameOf, type ActivityItem } from './activity-model.js'
import type { ActivityEntryNames } from './ActivityDetailBody.js'
import type { EntryActions } from './use-entry-actions.js'
import { SPACING } from './nc-tokens.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

export function ActivityViewer({
  item,
  names,
  isAdmin,
  actions,
}: {
  readonly item: ActivityItem
  readonly names: ActivityEntryNames
  readonly isAdmin: boolean
  readonly actions: EntryActions
}): React.JSX.Element | null {
  const t = useNcT()
  const language = useNcLanguage()
  const { colors } = useKitTheme()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const notice = useNotice()
  const { viewing } = actions
  if (viewing === null) return null
  const exportRecord = item.export
  const file = viewing.kind === 'file' ? viewing.file : undefined
  const url = file === undefined ? actions.exportUrl : hubUrl(file.downloadPath)
  const headers = url === null ? undefined : authHeaders(url)
  const media: ViewerMedia =
    url === null
      ? { kind: 'unavailable', message: t('app.activity.exportLink'), severity: 'danger' }
      : file?.mediaType === 'audio'
        ? { kind: 'unavailable', message: t('app.activity.audioOnly'), severity: 'muted' }
        : file !== undefined && (file.mediaType === 'image' || file.mediaType === 'gif')
          ? { kind: 'image', url, ...(headers === undefined ? {} : { headers }) }
          : { kind: 'video', url, ...(headers === undefined ? {} : { headers }) }
  const mime = file?.mime ?? 'video/mp4'
  const fileName = file === undefined ? `${exportRecord?.id ?? 'export'}.mp4` : fileNameOf(file)
  return (
    <MediaViewer
      visible
      title={names.title}
      media={media}
      metaRows={[
        { key: 'when', label: t('app.activity.detail.when'), value: new Date(item.atMs).toLocaleString(language) },
        { key: 'camera', label: t(names.cameraLabelKey), value: names.camera },
        ...(item.ruleName === undefined
          ? []
          : [{ key: 'rule', label: t('app.activity.detail.rule'), value: item.ruleName }]),
      ]}
      actions={
        <View style={styles.actions}>
          {url === null ? null : (
            <ViewerButton
              icon="download"
              label={t('app.activity.download')}
              color={colors.foreground}
              onPress={() => void actions.deliver(url, fileName, mime)}
            />
          )}
          {(actions.canDelete && file !== undefined) || (viewing.kind === 'export' && isAdmin) ? (
            <ViewerButton
              icon="trash-2"
              label={t('app.activity.delete')}
              color={colors.danger}
              onPress={() => void (file === undefined ? actions.removeExport() : actions.removeFile(file))}
            />
          ) : null}
        </View>
      }
      accent={colors.background}
      mediaId={file?.id ?? exportRecord?.id ?? item.id}
      onMediaError={() => notice({ title: t('app.activity.playFailed') })}
      closeLabel={t('app.close')}
      onClose={() => actions.setViewing(null)}
    />
  )
}

function ViewerButton({
  icon,
  label,
  color,
  onPress,
}: {
  readonly icon: string
  readonly label: string
  readonly color: string
  readonly onPress: () => void
}): React.JSX.Element {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button" accessibilityLabel={label}>
      <Icon name={icon} size={20} color={color} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: SPACING.xl, alignItems: 'center' },
})
