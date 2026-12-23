/**
 * ActivityViewer — the host's `MediaViewer` for a ready recording export of an entry: download in its top
 * bar, delete for an administrator. The files of a notification are opened by the gallery.
 */
import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import {
  Icon,
  MediaViewer,
  useAuthHeaders,
  useKitTheme,
  useNotice,
  type ViewerMedia,
} from '@dominevo/viewer-kit'
import type { ActivityItem } from './activity-model.js'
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
  const authHeaders = useAuthHeaders()
  const notice = useNotice()
  const { viewing } = actions
  if (viewing === null) return null
  const exportRecord = item.export
  const url = actions.exportUrl
  const headers = url === null ? undefined : authHeaders(url)
  const media: ViewerMedia =
    url === null
      ? { kind: 'unavailable', message: t('app.activity.exportLink'), severity: 'danger' }
      : { kind: 'video', url, ...(headers === undefined ? {} : { headers }) }
  const fileName = `${exportRecord?.id ?? 'export'}.mp4`
  return (
    <MediaViewer
      visible
      title={names.title}
      media={media}
      metaRows={[
        {
          key: 'when',
          label: t('app.activity.detail.when'),
          value: new Date(item.atMs).toLocaleString(language),
        },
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
              onPress={() => void actions.deliver(url, fileName, 'video/mp4')}
            />
          )}
          {isAdmin ? (
            <ViewerButton
              icon="trash-2"
              label={t('app.activity.delete')}
              color={colors.danger}
              onPress={() => void actions.removeExport()}
            />
          ) : null}
        </View>
      }
      accent={colors.background}
      mediaId={exportRecord?.id ?? item.id}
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
