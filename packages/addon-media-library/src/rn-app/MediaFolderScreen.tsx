/**
 * MediaFolderScreen — where a title is kept (administrators): move its files to another folder, or
 * point it at a folder that already has them. While a move runs, the page is about the move.
 */
import React, { useState } from 'react'
import type { MediaMoveStatus, MediaMoveTargets } from '@dominevo/types'
import { Section } from '@dominevo/viewer-kit'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaFilesPage } from './components/MediaFilesPage.js'
import { MediaFolderSheet, type PickedFolder } from './components/MediaFolderSheet.js'
import { MediaMoveEnd } from './components/MediaMoveEnd.js'
import { MediaMoveProgress } from './components/MediaMoveProgress.js'
import { MediaPageNote } from './components/MediaPageNote.js'
import { MediaPrimaryButton } from './components/MediaPrimaryButton.js'
import { MediaSkeleton, skeletonKeys } from './components/MediaSkeleton.js'
import { MediaValueRow } from './components/MediaValueRow.js'
import { formatBytes, readErrorKey } from './media-files.js'
import { folderPreviewPath, type FolderMode } from './media-routes.js'
import { useTitleFiles } from './use-media-files.js'
import { useMoveStatus, useMoveTargets } from './use-media-folder.js'
import { useMediaLanguage } from './use-media.js'
import { useMediaNav } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

const PENDING_ROWS = 3
const PENDING = { height: 56 }
const MODES: readonly FolderMode[] = ['move', 'use']

export interface MediaFolderScreenProps {
  readonly itemId: string
}

export function MediaFolderScreen({ itemId }: MediaFolderScreenProps): React.JSX.Element {
  const t = useMediaT()
  return (
    <MediaFilesPage title={t('media.files.folder')} testID="media-folder-page">
      <Body itemId={itemId} />
    </MediaFilesPage>
  )
}

function Body({ itemId }: MediaFolderScreenProps): React.JSX.Element {
  const t = useMediaT()
  const status = useMoveStatus()
  const targets = useMoveTargets(itemId)
  const move = status.data?.itemId === itemId ? status.data : null
  if (move?.state === 'running') return <MediaMoveProgress status={move} />
  // A read of the move that failed over “never moved” says nothing about now: one may run. The
  // time of the failure stays through the next try, so the page does not flicker while it polls.
  const unread =
    status.data == null && (status.isError || status.errorUpdatedAt > status.dataUpdatedAt)
  const failed = unread
    ? status
    : targets.isError && targets.data === undefined
      ? targets
      : undefined
  if (failed !== undefined) {
    return (
      <MediaErrorState
        title={t('media.files.folderPage.loadFailed')}
        body={t(readErrorKey(failed.error))}
        onRetry={() => {
          void status.refetch()
          void targets.refetch()
        }}
      />
    )
  }
  if (status.data === undefined || targets.data === undefined) {
    return (
      <>
        {skeletonKeys(PENDING_ROWS).map((key) => (
          // ui-check-ok: skeleton geometry only (a row height), no colour or spacing
          <MediaSkeleton key={key} testID="media-files-pending" style={PENDING} />
        ))}
      </>
    )
  }
  return <Choose itemId={itemId} targets={targets.data} ended={move} />
}

interface ChooseProps {
  readonly itemId: string
  readonly targets: MediaMoveTargets
  readonly ended: MediaMoveStatus | null
}

function Choose({ itemId, targets, ended }: ChooseProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const nav = useMediaNav()
  const files = useTitleFiles(itemId).data
  const [mode, setMode] = useState<FolderMode>('move')
  const [picked, setPicked] = useState<PickedFolder | null>(null)
  const [picking, setPicking] = useState(false)
  const library = targets.folders.find((folder) => folder.id === picked?.folderId)
  const holding =
    files === undefined
      ? null
      : [
          t('media.files.count', { count: files.fileCount }),
          formatBytes(files.totalBytes, locale),
        ].join(' · ')
  return (
    <>
      {ended === null ? null : <MediaMoveEnd status={ended} />}
      <Section title={t('media.files.folderPage.now')}>
        {targets.from.map((path, index) => (
          <MediaValueRow
            key={path}
            icon="folder"
            label={path}
            line={holding}
            wrap
            last={index === targets.from.length - 1}
          />
        ))}
      </Section>
      {targets.folders.length === 0 ? (
        <MediaPageNote text={t('media.files.folderPage.noLibrary')} />
      ) : (
        <>
          <Section title={t('media.files.folderPage.what')}>
            {MODES.map((entry, index) => (
              <MediaValueRow
                key={entry}
                testID={`media-folder-mode-${entry}`}
                label={t(`media.files.folderPage.${entry}`)}
                line={t(`media.files.folderPage.${entry}Line`)}
                checked={mode === entry}
                wrap
                onPress={() => setMode(entry)}
                last={index === MODES.length - 1}
              />
            ))}
          </Section>
          <Section title={t('media.files.folderPage.newFolder')}>
            <MediaValueRow
              testID="media-folder-new"
              icon="folder"
              label={
                picked === null || library === undefined
                  ? t('media.files.folderPage.choose')
                  : `${library.path}/${picked.name}`
              }
              line={
                library === undefined
                  ? null
                  : library.freeBytes === null
                    ? t('media.files.freeUnknown')
                    : t('media.files.free', { size: formatBytes(library.freeBytes, locale) })
              }
              wrap
              onPress={() => setPicking(true)}
              last
            />
          </Section>
          <MediaPageNote text={t('media.files.folderPage.onlyLibrary')} />
          {picked === null ? null : (
            <MediaPrimaryButton
              icon="chevron-right"
              label={t('media.files.folderPage.preview')}
              testID="media-folder-preview"
              onPress={() =>
                nav.open(
                  folderPreviewPath({
                    id: itemId,
                    mode,
                    to: picked.folderId,
                    name: picked.name,
                  }),
                )
              }
            />
          )}
        </>
      )}
      {picking ? (
        <MediaFolderSheet
          targets={targets}
          picked={picked}
          onClose={() => setPicking(false)}
          onPick={(next) => {
            setPicked(next)
            setPicking(false)
          }}
        />
      ) : null}
    </>
  )
}
