/**
 * ActivityGallery — the files of one notification as the kit's `MediaGallery` (planning#1289): a selected
 * pane, a strip, Share / Save / Delete, Full screen. This file only feeds it: the items come from
 * `gallery-model`, the three actions from the entry's hooks. A rejection is the kit's own notice.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useAuthHeaders, useHubUrl } from '@dominevo/viewer-kit'
import { fileNameOf, type ActivityItem } from './activity-model.js'
import {
  canDeleteFiles,
  fileOfGalleryItem,
  formatBytes,
  galleryItems,
  type GalleryFormat,
} from './gallery-model.js'
import { KitMediaGallery, useShareMedia } from './kit-extras.js'
import type { EntryActions } from './use-entry-actions.js'
import { SPACING } from './nc-tokens.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

export function ActivityGallery({
  item,
  source,
  isAdmin,
  actions,
}: {
  readonly item: ActivityItem
  /** The camera, or the bucket a post belongs to. */
  readonly source: string
  readonly isAdmin: boolean
  readonly actions: EntryActions
}): React.JSX.Element | null {
  const t = useNcT()
  const language = useNcLanguage()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const shareMedia = useShareMedia()
  // Host API 19 (the floor of this app) declares the gallery; the type still allows its absence.
  if (KitMediaGallery === undefined) return null
  const format: GalleryFormat = {
    when: (ms) => new Date(ms).toLocaleString(language),
    size: formatBytes,
    source,
    resolve: (path) => {
      const url = hubUrl(path)
      const headers = authHeaders(url)
      return { url, ...(headers === undefined ? {} : { headers }) }
    },
    missingReason: (reason) => t(`app.activity.gallery.reason.${reason}`),
    unknownLabel: t('app.activity.gallery.unknownFile'),
  }
  return (
    <View style={styles.root}>
      <KitMediaGallery
        testID="nc-activity-gallery"
        items={galleryItems(item, format)}
        load={item.filesLoad}
        canDelete={canDeleteFiles(item, isAdmin)}
        onShare={async (galleryItem) => {
          const file = fileOfGalleryItem(item, galleryItem.id)
          if (file === undefined || galleryItem.url === undefined) return
          const outcome = await shareMedia.share({
            url: galleryItem.url,
            fileName: fileNameOf(file),
            mimeType: file.mime,
          })
          if (outcome === 'failed') throw new Error('share failed')
        }}
        onSave={async (galleryItem) => {
          const file = fileOfGalleryItem(item, galleryItem.id)
          if (file === undefined || galleryItem.url === undefined) return
          await actions.deliver(galleryItem.url, fileNameOf(file), file.mime)
        }}
        onDelete={async (galleryItem) => {
          const file = fileOfGalleryItem(item, galleryItem.id)
          if (file !== undefined) await actions.removeFile(file)
        }}
        onRetry={actions.refresh}
        onStartLive={() => undefined}
      />
    </View>
  )
}

/** The widest the gallery grows: on a wide pane a full-width picture would push the message and the facts off the screen. */
export const GALLERY_MAX_WIDTH = 720

const styles = StyleSheet.create({
  root: { gap: SPACING.md, width: '100%', maxWidth: GALLERY_MAX_WIDTH },
})
