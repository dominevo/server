/**
 * The "Files and folder" entry of a series' or film's menu. An administrator's: for anyone else there
 * is no entry at all. The count is read only while the menu is on screen.
 */
import React from 'react'
import { Text } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import type { MediaMenuSection } from './components/MediaWatchSheet.js'
import { filesPath } from './media-routes.js'
import { useFilesAdmin, useTitleFiles } from './use-media-files.js'
import { useMediaNav } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

export function useFilesMenu(itemId: string | null): readonly MediaMenuSection[] {
  const t = useMediaT()
  const nav = useMediaNav()
  const admin = useFilesAdmin()
  if (!admin || itemId === null) return []
  return [
    {
      id: 'files',
      entries: [
        {
          id: 'open',
          icon: 'folder',
          label: t('media.files.menu'),
          trailing: <FileCount itemId={itemId} />,
          onPress: () => nav.open(filesPath(itemId)),
        },
      ],
    },
  ]
}

function FileCount({ itemId }: { readonly itemId: string }): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const files = useTitleFiles(itemId)
  if (files.data === undefined) return null
  return (
    <Text style={{ color: colors.foregroundMuted }}>
      {t('media.files.count', { count: files.data.fileCount })}
    </Text>
  )
}
