/**
 * MediaBinSheet — the one confirmation of a move to the bin: what would move as the hub answers it,
 * how much it is, what becomes of a followed title and the notice of a shared folder. After the move
 * it says, file by file, why anything stayed.
 */
import React, { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { MediaBinMove, MediaBinPreview } from '@dominevo/types'
import {
  Section,
  SheetHeader,
  SheetModal,
  ToggleRow,
  useKitTheme,
  useNotice,
} from '@dominevo/viewer-kit'
import { MediaErrorState } from '../MediaErrorState.js'
import {
  episodeNumbersLabel,
  errorKey,
  readErrorKey,
  fileLabel,
  followView,
  formatBytes,
  lesserCopies,
  refusalKey,
  stayedLines,
  type EpisodeTitles,
} from '../media-files.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useBinFiles, useBinPreview } from '../use-media-files.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaPrimaryButton } from './MediaPrimaryButton.js'
import { MediaSkeleton } from './MediaSkeleton.js'
import { MediaValueRow } from './MediaValueRow.js'

export interface MediaBinSheetProps {
  readonly itemId: string
  /** `null`: every file of the title. */
  readonly fileIds: readonly string[] | null
  readonly titles: EpisodeTitles
  readonly onClose: () => void
  /** Something moved: what was chosen is not chosen any more. */
  readonly onMoved: () => void
}

export function MediaBinSheet({
  itemId,
  fileIds,
  titles,
  onClose,
  onMoved,
}: MediaBinSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const notify = useNotice()
  const preview = useBinPreview(itemId, fileIds)
  const move = useBinFiles()
  const [stop, setStop] = useState(true)
  const [partial, setPartial] = useState<MediaBinMove | null>(null)
  const data = preview.data

  const confirm = (shown: MediaBinPreview): void => {
    const stopFetching = shown.stopFetching === 'possible' && stop
    move.mutate(
      { itemId, fileIds, stopFetching },
      {
        onSuccess: (done) => {
          if (done.moved > 0) onMoved()
          if (done.results.some((result) => result.refusal !== null)) {
            setPartial(done)
            return
          }
          notify({
            title: t('media.files.result.moved', { count: done.moved }),
            ...(done.stoppedFetching ? { message: t('media.files.result.stopped') } : {}),
            dismissLabel: t('media.common.ok'),
          })
          onClose()
        },
      },
    )
  }

  const heading =
    partial !== null
      ? t('media.files.result.partial', {
          count: partial.moved,
          total: partial.results.length,
        })
      : data === undefined
        ? t('media.files.confirm.titleWaiting')
        : t('media.files.confirm.title', { count: data.files.length })

  return (
    <SheetModal
      visible
      onClose={onClose}
      testID="media-bin-sheet"
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.backgroundElevated, paddingBottom: insets.bottom + SPACING.lg },
      ]}
    >
      <SheetHeader title={heading} onClose={onClose} />
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        {partial !== null ? (
          <Stayed result={partial} stopAsked={move.variables?.stopFetching === true} />
        ) : preview.isError ? (
          <MediaErrorState
            title={t('media.files.confirm.failed')}
            body={t(readErrorKey(preview.error))}
            onRetry={() => void preview.refetch()}
          />
        ) : data === undefined ? (
          <View testID="media-bin-pending">
            <MediaSkeleton style={styles.skeleton} />
            <MediaSkeleton style={styles.skeleton} />
          </View>
        ) : (
          <Preview preview={data} titles={titles} stop={stop} onStop={setStop} />
        )}
        {move.isError ? (
          <Text style={[styles.note, { color: colors.danger }]} testID="media-bin-failed">
            {t(errorKey(move.error))}
          </Text>
        ) : null}
        {partial !== null ? (
          <MediaOutlineButton
            label={t('media.common.ok')}
            testID="media-bin-ok"
            onPress={onClose}
          />
        ) : (
          <View style={styles.buttons}>
            <MediaPrimaryButton
              icon="trash-2"
              label={t('media.files.confirm.move')}
              tone="danger"
              disabled={data === undefined || move.isPending}
              testID="media-bin-confirm"
              onPress={() => {
                if (data !== undefined) confirm(data)
              }}
            />
            <MediaOutlineButton label={t('media.files.cancel')} onPress={onClose} />
          </View>
        )}
      </ScrollView>
    </SheetModal>
  )
}

interface PreviewProps {
  readonly preview: MediaBinPreview
  readonly titles: EpisodeTitles
  readonly stop: boolean
  readonly onStop: (next: boolean) => void
}

function Preview({ preview, titles, stop, onStop }: PreviewProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const { colors } = useKitTheme()
  const follow = followView(preview, stop, t)
  const copies = lesserCopies(preview.files)
  const muted = { color: colors.foregroundMuted }
  const nameOf = (file: MediaBinPreview['files'][number]): string => {
    if (file.seasonNumber === null) return fileLabel(file, titles)
    const code = episodeNumbersLabel(file.episodeNumbers)
    const rest = copies.has(file.id)
      ? [t('media.files.copy'), file.quality].filter((part) => part !== null).join(' ')
      : (titles.get(file.episodeNumbers[0] ?? -1) ?? '')
    return [`S${file.seasonNumber} ${code}`, rest].filter((part) => part !== '').join(' · ')
  }
  return (
    <>
      <Section>
        {preview.files.map((file, index) => (
          <MediaValueRow
            key={file.id}
            testID={`media-bin-file-${file.id}`}
            label={nameOf(file)}
            line={[
              file.name,
              ...(file.extras.length > 0
                ? [t('media.files.confirm.with', { count: file.extras.length })]
                : []),
              ...(file.state === 'free'
                ? []
                : [t('media.files.confirm.stays', { reason: t(refusalKey(file.state)) })]),
            ].join('\n')}
            value={formatBytes(file.bytes, locale)}
            last={index === preview.files.length - 1}
            wrap
          />
        ))}
      </Section>
      <Text style={[styles.note, muted]}>
        {[
          t('media.files.confirm.total', { size: formatBytes(preview.totalBytes, locale) }),
          t('media.files.confirm.keep', { count: preview.keepDays }),
        ].join('. ')}
      </Text>
      {preview.sharedManager ? (
        <Text
          testID="media-bin-shared"
          style={[styles.warning, { color: colors.foreground, borderColor: colors.warning }]}
        >
          {t('media.files.confirm.shared')}
        </Text>
      ) : null}
      {follow.toggle === null ? null : (
        <Section>
          {/* save-discard: the switch is part of the question; the confirm button writes */}
          <ToggleRow
            label={t('media.files.confirm.stop')}
            description={follow.toggle}
            value={stop}
            onValueChange={onStop}
          />
        </Section>
      )}
      {follow.stays.length === 0 ? null : (
        <Text testID="media-bin-followed" style={[styles.note, muted]}>
          {follow.stays.join(' ')}
        </Text>
      )}
    </>
  )
}

function Stayed({
  result,
  stopAsked,
}: {
  readonly result: MediaBinMove
  readonly stopAsked: boolean
}): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <View style={styles.stayed} testID="media-bin-partial">
      {stayedLines(result.results, t).map((line) => (
        <Text key={line} style={[styles.line, { color: colors.foreground }]}>
          {line}
        </Text>
      ))}
      {stopAsked && !result.stoppedFetching ? (
        <Text style={[styles.note, { color: colors.foregroundMuted }]}>
          {t('media.files.result.stillFollowed')}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
    paddingHorizontal: SPACING.xl,
  },
  scroll: { flexShrink: 1 },
  body: { gap: SPACING.lg, paddingTop: SPACING.md },
  skeleton: { height: 56, marginBottom: SPACING.md },
  note: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 18 },
  warning: {
    fontSize: TYPOGRAPHY.size.md,
    lineHeight: 20,
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
  },
  buttons: { gap: SPACING.md },
  stayed: { gap: SPACING.md },
  line: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20 },
})
