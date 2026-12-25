/**
 * FileMediaView — a picture, a video or a sound in the kit's media window, over the list. The bytes come straight
 * from the machine; a picture stays in memory and is never written on the device.
 */
import React from 'react'
import {
  MediaViewer,
  SheetIconButton,
  useAuthHeaders,
  useHubUrl,
  useKitTheme,
  type ViewerMetaRow,
} from '@dominevo/viewer-kit'
import { formatSize, formatWhen } from './net-model.js'
import { viewPath } from './net-transfer.js'
import { isMediaOpen, placeOf } from './open-file.js'
import type { OpenFiles } from './OpenFiles.js'
import { ShareCard } from './ShareCard.js'
import { useNetLanguage, useNetT } from './use-net-t.js'

/** Names the window in the kit's log: never the file, whose name is the person's own. */
const MEDIA_ID = 'net-tools-file'

export function FileMediaView({ files }: { readonly files: OpenFiles }): React.JSX.Element | null {
  const t = useNetT()
  const language = useNetLanguage()
  const { colors } = useKitTheme()
  const hubUrl = useHubUrl()
  const headersOf = useAuthHeaders()
  const { state, sharing } = files
  if (state === null || !isMediaOpen(state)) return null
  const { file, view } = state
  const url = hubUrl(viewPath(file.address))
  const headers = headersOf(url)
  const unknown = t('net.file.infoUnknown')
  const metaRows: readonly ViewerMetaRow[] = [
    { key: 'size', label: t('net.file.size'), value: formatSize(file.size) ?? unknown },
    {
      key: 'modified',
      label: t('net.file.modified'),
      value: formatWhen(file.modifiedAt, language) ?? unknown,
    },
    { key: 'folder', label: t('net.file.folder'), value: placeOf(file) },
  ]
  return (
    <MediaViewer
      visible
      title={file.name}
      // The kit plays a sound with the same player as a video.
      media={{
        kind: view.view === 'image' ? 'image' : 'video',
        url,
        ...(headers === undefined ? {} : { headers }),
      }}
      metaRows={metaRows}
      actions={
        SheetIconButton === undefined ? null : (
          <>
            {sharing.canShare(file) ? (
              <SheetIconButton
                icon="share-2"
                label={t('net.file.share')}
                onPress={() => sharing.send(file)}
              />
            ) : null}
            <SheetIconButton
              icon="download"
              label={t('net.file.download')}
              onPress={() => files.download(file)}
            />
          </>
        )
      }
      beforeMeta={<ShareCard sharing={sharing} />}
      accent={colors.foregroundMuted}
      mediaId={MEDIA_ID}
      onMediaError={files.mediaFailed}
      closeLabel={t('net.file.closeViewer')}
      onClose={files.back}
      imageCache="memory"
      fitStage
      zoomImage
    />
  )
}
