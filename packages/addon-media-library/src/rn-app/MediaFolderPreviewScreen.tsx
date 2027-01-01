/**
 * MediaFolderPreviewScreen — what a move, or using another folder, would do, before it is done. A
 * refusal stands where the button would be.
 */
import React, { useState } from 'react'
import type { MediaMovePreview, MediaUseFolderPreview } from '@dominevo/types'
import { Section, ToggleRow } from '@dominevo/viewer-kit'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaFilesPage } from './components/MediaFilesPage.js'
import { MediaOutlineButton } from './components/MediaOutlineButton.js'
import { MediaPageNote } from './components/MediaPageNote.js'
import { MediaPrimaryButton } from './components/MediaPrimaryButton.js'
import { MediaSkeleton, skeletonKeys } from './components/MediaSkeleton.js'
import { MediaValueRow } from './components/MediaValueRow.js'
import { errorKey, formatBytes, readErrorKey } from './media-files.js'
import { missingLabel, movePreviewChanged, startGate, usePreviewChanged } from './media-folder.js'
import type { FolderPreviewParams } from './media-routes.js'
import {
  type FolderChoice,
  useMovePreview,
  useStartMove,
  useUseFolder,
  useUsePreview,
} from './use-media-folder.js'
import { useFilesAdmin } from './use-media-files.js'
import { useMediaLanguage } from './use-media.js'
import { useMediaNav } from './use-media-nav.js'
import { useMediaNotice } from './use-media-notice.js'
import { useMediaT } from './use-media-t.js'

const PENDING_ROWS = 4
const PENDING = { height: 56 }
const STAYS = ['watched', 'lists', 'card'] as const

export function MediaFolderPreviewScreen({
  id,
  mode,
  to,
  name,
}: FolderPreviewParams): React.JSX.Element {
  const t = useMediaT()
  const admin = useFilesAdmin()
  const choice: FolderChoice = { itemId: id, folderId: to, folderName: name }
  return (
    <MediaFilesPage title={t('media.files.preview.title')} testID="media-folder-preview-page">
      {mode === 'move' ? (
        <Move choice={choice} admin={admin} />
      ) : (
        <Use choice={choice} admin={admin} />
      )}
    </MediaFilesPage>
  )
}

interface ModeProps {
  readonly choice: FolderChoice
  readonly admin: boolean
}

interface Unread {
  readonly isError: boolean
  readonly error: unknown
  readonly refetch: () => unknown
}

function Pending({ read }: { readonly read: Unread }): React.JSX.Element {
  const t = useMediaT()
  if (read.isError) {
    return (
      <MediaErrorState
        title={t('media.files.preview.loadFailed')}
        body={t(readErrorKey(read.error))}
        onRetry={() => void read.refetch()}
      />
    )
  }
  return (
    <>
      {skeletonKeys(PENDING_ROWS).map((key) => (
        // ui-check-ok: skeleton geometry only (a row height), no colour or spacing
        <MediaSkeleton key={key} testID="media-files-pending" style={PENDING} />
      ))}
    </>
  )
}

/**
 * Asks the preview again before acting: what the person read may no longer hold. Changed, the new
 * one is on the page and they press again; unanswered, nothing is done.
 */
function useAskedAgain<T>(
  read: { readonly refetch: () => Promise<{ data?: T; error: unknown }> },
  differs: (shown: T, fresh: T) => boolean,
) {
  const t = useMediaT()
  const [changed, setChanged] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const act = async (shown: T, then: () => void): Promise<void> => {
    const fresh = await read.refetch()
    if (fresh.data === undefined || fresh.error !== null) {
      setFailed(t(readErrorKey(fresh.error)))
      return
    }
    setFailed(null)
    const moved = differs(shown, fresh.data)
    setChanged(moved)
    if (!moved) then()
  }
  return { changed, failed, act }
}

/** From where to where. `to` is `null` when the hub would not resolve it. */
function Places({
  from,
  to,
  name,
}: {
  readonly from: readonly string[]
  readonly to: string | null
  readonly name: string
}): React.JSX.Element {
  const t = useMediaT()
  return (
    <>
      <MediaValueRow label={t('media.files.preview.from')} line={from.join('\n')} wrap />
      <MediaValueRow label={t('media.files.preview.to')} line={to ?? name} wrap />
    </>
  )
}

interface ActionsProps {
  /** `null`: it can be done. */
  readonly refusal: string | null
  readonly label: string
  readonly icon: string
  readonly disabled: boolean
  /** Why the button waits, said above it. */
  readonly waits: string | null
  /** What the hub refused or did not answer when it was pressed. */
  readonly failed: string | null
  /** The preview changed at the last press: said, and another press is waited for. */
  readonly changed: boolean
  readonly onPress: () => void
}

function Actions({
  refusal,
  label,
  icon,
  disabled,
  waits,
  failed,
  changed,
  onPress,
}: ActionsProps): React.JSX.Element {
  const t = useMediaT()
  const nav = useMediaNav()
  return (
    <>
      {failed === null ? null : <MediaPageNote tone="danger" text={failed} />}
      {changed ? (
        <MediaPageNote
          tone="warning"
          testID="media-folder-changed"
          text={t('media.files.preview.changed')}
        />
      ) : null}
      {refusal !== null ? (
        <MediaPageNote
          tone="warning"
          testID="media-folder-refused"
          text={t(`media.files.folderRefusal.${refusal}`)}
        />
      ) : (
        <>
          {waits === null ? null : <MediaPageNote text={waits} />}
          <MediaPrimaryButton
            icon={icon}
            label={label}
            disabled={disabled}
            testID="media-folder-start"
            onPress={onPress}
          />
        </>
      )}
      <MediaOutlineButton label={t('media.files.cancel')} onPress={nav.back} />
    </>
  )
}

function Move({ choice, admin }: ModeProps): React.JSX.Element {
  const t = useMediaT()
  const read = useMovePreview(choice, admin)
  const start = useStartMove()
  const nav = useMediaNav()
  const [confirmed, setConfirmed] = useState(false)
  const again = useAskedAgain(read, movePreviewChanged)
  const preview = read.data
  if (preview === undefined) return <Pending read={read} />
  // a refusal met when starting replaces the button, as one known before
  const refusal = start.data?.refusal ?? preview.refusal
  const gate = startGate({ ...preview, refusal }, confirmed)
  return (
    <>
      <MoveFacts preview={preview} name={choice.folderName} />
      {preview.sharedManager ? (
        <MediaPageNote tone="warning" text={t('media.files.preview.shared')} />
      ) : null}
      {preview.emptyLibrary ? (
        <>
          <MediaPageNote tone="warning" text={t('media.files.preview.emptyLibrary')} />
          <Section>
            <ToggleRow
              // save-discard: a confirmation held on this page only; nothing is saved
              label={t('media.files.preview.rightDisk')}
              value={confirmed}
              onValueChange={setConfirmed}
              switchTestID="media-folder-disk"
              switchAccessibilityLabel={t('media.files.preview.rightDisk')}
              last
            />
          </Section>
        </>
      ) : null}
      <Refused preview={preview} />
      <Section title={t('media.files.preview.stays')}>
        {STAYS.map((entry, index) => (
          <MediaValueRow
            key={entry}
            label={t(`media.files.preview.stay.${entry}`)}
            line={null}
            checked
            wrap
            last={index === STAYS.length - 1}
          />
        ))}
      </Section>
      <Actions
        refusal={refusal}
        icon="folder"
        label={t('media.files.preview.move')}
        disabled={gate !== 'ready' || start.isPending || read.isFetching}
        waits={gate === 'confirm' ? t('media.files.preview.confirmFirst') : null}
        failed={start.isError ? t(errorKey(start.error)) : again.failed}
        changed={again.changed}
        onPress={() =>
          void again.act(preview, () =>
            start.mutate(choice, {
              onSuccess: (started) => {
                if (started.operationId !== null) nav.back()
              },
            }),
          )
        }
      />
    </>
  )
}

function MoveFacts({
  preview,
  name,
}: {
  readonly preview: MediaMovePreview
  readonly name: string
}): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  // A preview refused before it could look counts nothing: no figure is shown as zero.
  const counted = preview.videos + preview.otherFiles > 0
  return (
    <Section title={t('media.files.preview.move_section')}>
      <Places from={preview.from} to={preview.to} name={name} />
      {!counted ? null : (
        <>
          <MediaValueRow
            testID="media-folder-files"
            label={t('media.files.preview.files')}
            line={null}
            value={t('media.files.preview.filesValue', {
              videos: preview.videos,
              others: preview.otherFiles,
            })}
          />
          <MediaValueRow
            testID="media-folder-copy"
            label={t('media.files.preview.copy')}
            line={preview.sameDisk ? t('media.files.preview.sameDisk') : null}
            value={
              preview.sameDisk
                ? t('media.files.preview.nothing')
                : formatBytes(preview.copyBytes, locale)
            }
          />
          <MediaValueRow
            label={t('media.files.preview.freeAfter')}
            line={null}
            value={
              preview.freeBytesAfter === null
                ? t('media.files.preview.unknown')
                : formatBytes(preview.freeBytesAfter, locale)
            }
            last
          />
        </>
      )}
    </Section>
  )
}

/** The files that forbid the move, and the names already taken at the new place. */
function Refused({ preview }: { readonly preview: MediaMovePreview }): React.JSX.Element {
  const t = useMediaT()
  const rows = [
    ...preview.refused.map((file) => ({
      name: file.name,
      why: t(`media.files.refusal.${file.refusal}`),
    })),
    ...preview.present.map((name) => ({ name, why: t('media.files.refusal.target-exists') })),
  ]
  if (rows.length === 0) return <></>
  return (
    <Section title={t('media.files.preview.cannot')}>
      {rows.map((row, index) => (
        <MediaValueRow
          key={`${row.name}:${row.why}`}
          label={row.name}
          line={row.why}
          wrap
          last={index === rows.length - 1}
        />
      ))}
    </Section>
  )
}

function Use({ choice, admin }: ModeProps): React.JSX.Element {
  const t = useMediaT()
  const read = useUsePreview(choice, admin)
  const apply = useUseFolder()
  const nav = useMediaNav()
  const notice = useMediaNotice()
  const again = useAskedAgain(read, usePreviewChanged)
  const preview = read.data
  if (preview === undefined) return <Pending read={read} />
  const refusal = apply.data?.refusal ?? preview.refusal
  return (
    <>
      <UseFacts preview={preview} name={choice.folderName} />
      {preview.historyLost > 0 ? (
        <MediaPageNote
          tone="warning"
          testID="media-folder-lost"
          text={t('media.files.preview.historyLost', { count: preview.historyLost })}
        />
      ) : null}
      <Missing preview={preview} />
      <MediaPageNote text={t('media.files.preview.useNothing')} />
      <Actions
        refusal={refusal}
        icon="check"
        label={t('media.files.preview.use')}
        disabled={apply.isPending || read.isFetching}
        waits={null}
        failed={apply.isError ? t(errorKey(apply.error)) : again.failed}
        changed={again.changed}
        onPress={() =>
          void again.act(preview, () =>
            apply.mutate(choice, {
              onSuccess: (done) => {
                if (done.refusal !== null) return
                notice({
                  title: t('media.files.preview.used', { count: done.changed }),
                  ...(done.historyLost === 0
                    ? {}
                    : {
                        message: t('media.files.preview.historyLost', { count: done.historyLost }),
                      }),
                })
                nav.back()
              },
            }),
          )
        }
      />
    </>
  )
}

function UseFacts({
  preview,
  name,
}: {
  readonly preview: MediaUseFolderPreview
  readonly name: string
}): React.JSX.Element {
  const t = useMediaT()
  return (
    <Section title={t('media.files.preview.use_section')}>
      <Places from={preview.from} to={preview.to} name={name} />
      {preview.total === 0 ? null : (
        <MediaValueRow
          label={t('media.files.preview.found')}
          line={null}
          value={t('media.files.preview.foundValue', {
            found: preview.found,
            total: preview.total,
          })}
          last
        />
      )}
    </Section>
  )
}

function Missing({ preview }: { readonly preview: MediaUseFolderPreview }): React.JSX.Element {
  const t = useMediaT()
  const { missing } = preview
  // with nothing found the refusal says it: the whole title is not a list of what is missing
  if (missing.length === 0 || preview.found === 0) return <></>
  return (
    <>
      <Section title={t('media.files.preview.missing', { count: missing.length })}>
        {missing.map((entry, index) => (
          <MediaValueRow
            key={`${entry.name}:${index}`}
            label={missingLabel(entry)}
            line={entry.episodeNumber === null ? null : entry.name}
            wrap
            last={index === missing.length - 1}
          />
        ))}
      </Section>
      <MediaPageNote text={t('media.files.preview.missingStay')} />
    </>
  )
}
