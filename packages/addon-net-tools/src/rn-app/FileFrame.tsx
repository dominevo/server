/**
 * FileFrame — the page of one open file: Back, its name and place, Edit and Share in the toolbar, Download and the
 * information behind `⋯`. The information opens over the page, which keeps its place. With it, the pieces every file
 * page shares: the skeleton while it opens, why it did not, and what can be done when there is nothing to show.
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { EmptyState, ErrorState, SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import type { KitHeaderAction } from '@dominevo/viewer-kit'
import type { NoPreview } from './file-kind.js'
import { FileInfoScreen } from './FileInfoScreen.js'
import { formatSize, parentOf } from './net-model.js'
import { problemOf } from './net-problem.js'
import { RADIUS, SPACING } from './net-tokens.js'
import { PushedFrame } from './NetUi.js'
import { noPreviewWords, placeOf, rowOf, type OpenFile } from './open-file.js'
import type { OpenFiles } from './OpenFiles.js'
import { ShareCard } from './ShareCard.js'
import { useNetT } from './use-net-t.js'

/** What every file page is given. */
export interface FilePageProps {
  readonly files: OpenFiles
  readonly file: OpenFile
  /** The section switch of a wide window, under the file's toolbar. */
  readonly belowBar?: React.ReactNode
}

export function FileFrame({
  files,
  file,
  belowBar,
  canEdit = false,
  bare = false,
  children,
}: FilePageProps & {
  readonly canEdit?: boolean
  /** Nothing can be done with a file that did not open. */
  readonly bare?: boolean
  readonly children: React.ReactNode
}): React.JSX.Element {
  const t = useNetT()
  const [info, setInfo] = useState(false)
  const { hostId, shareId, path } = file.address
  const edit: KitHeaderAction = {
    id: 'edit',
    icon: 'square-pen',
    label: t('net.file.edit'),
    onPress: () => files.edit(file),
  }
  const share: KitHeaderAction = {
    id: 'share',
    icon: 'share-2',
    label: t('net.file.share'),
    onPress: () => files.sharing.send(file),
  }
  const actions: readonly KitHeaderAction[] = bare
    ? []
    : [
        ...(canEdit ? [edit] : []),
        ...(files.sharing.canShare(file) ? [share] : []),
        {
          id: 'download',
          icon: 'download',
          label: t('net.file.download'),
          onPress: () => files.download(file),
          overflow: true,
        },
        {
          id: 'info',
          icon: 'info',
          label: t('net.file.info'),
          onPress: () => setInfo(true),
          overflow: true,
        },
      ]
  return (
    <View style={styles.fill}>
      <View style={info ? styles.hidden : styles.fill}>
        <PushedFrame
          title={file.name}
          subtitle={placeOf(file)}
          onClose={files.back}
          actions={actions}
          maxBarActions={2}
          belowBar={belowBar}
          fill
          testID="net-open-file"
        >
          <ShareCard sharing={files.sharing} />
          {children}
        </PushedFrame>
      </View>
      {info ? (
        <FileInfoScreen
          row={rowOf(file)}
          dir={parentOf(path)}
          hostId={hostId}
          shareId={shareId}
          subtitle={placeOf(file)}
          belowBar={belowBar}
          onClose={() => setInfo(false)}
        />
      ) : null}
    </View>
  )
}

/** Line lengths of a text that is not there yet; a blank one between two blocks. */
const SKELETON_LINES = [
  '62%',
  '40%',
  '48%',
  '30%',
  null,
  '44%',
  '56%',
  '58%',
  '34%',
  '28%',
] as const

export function FileSkeleton(): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.loading} testID="net-file-loading">
      <SkeletonBox style={styles.searchBox} />
      <View style={[styles.textBox, { borderColor: colors.border }]}>
        {SKELETON_LINES.map((width, index) =>
          width === null ? (
            <View key={index} style={styles.textLine} />
          ) : (
            <SkeletonBox key={index} style={[styles.textLine, { width }]} />
          ),
        )}
      </View>
    </View>
  )
}

export function FileFailed({
  reason,
  detail,
  onRetry,
}: {
  readonly reason: string | null
  readonly detail: string | null
  readonly onRetry?: () => void
}): React.JSX.Element | null {
  const t = useNetT()
  if (ErrorState === undefined) return null
  const problem = problemOf('openFile', reason, detail)
  // A cause with no sentence of its own: the technical text is all there is to say.
  const said = problem.cause === 'other' && problem.detail !== null ? ` (${problem.detail})` : ''
  return (
    <ErrorState
      title={t(problem.titleKey)}
      body={`${t(problem.bodyKey)}${said}`}
      {...(onRetry === undefined ? {} : { onRetry })}
      testID="net-file-failed"
    />
  )
}

export function FileNoPreview({
  files,
  file,
  none,
}: {
  readonly files: OpenFiles
  readonly file: OpenFile
  readonly none: NoPreview
}): React.JSX.Element {
  const t = useNetT()
  const words = noPreviewWords(none)
  const sizes: Readonly<Record<string, string>> =
    none.why === 'too-large'
      ? { size: formatSize(none.size) ?? '', limit: formatSize(none.limit) ?? '' }
      : {}
  // The kit draws a second button; its published types do not name it yet.
  const second = files.sharing.canShare(file)
    ? {
        secondaryAction: {
          label: t('net.file.share'),
          onPress: () => files.sharing.send(file),
        },
      }
    : {}
  return (
    <EmptyState
      icon={words.icon}
      title={t(words.titleKey)}
      body={t(words.bodyKey, sizes)}
      action={{ label: t('net.file.download'), onPress: () => files.download(file) }}
      {...second}
      testID="net-file-none"
    />
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  loading: {
    flex: 1,
    gap: SPACING.md,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xl,
  },
  // The kit's skeleton fills its parent unless it is told to take its own place.
  searchBox: { position: 'relative', height: 36, borderRadius: RADIUS.lg },
  textBox: {
    flex: 1,
    gap: 10,
    padding: SPACING.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADIUS.lg,
  },
  textLine: { position: 'relative', height: 10, borderRadius: RADIUS.pill },
})
