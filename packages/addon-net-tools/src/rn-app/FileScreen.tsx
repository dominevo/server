/**
 * FileScreen — the open file in the place of the Files area: the page its kind asks for. A picture, a video and a
 * sound are not here: they open in the kit's own window (`FileMediaView`).
 */
import React, { useMemo } from 'react'
import { View, StyleSheet } from 'react-native'
import { KitPdfView } from '@dominevo/viewer-kit'
import type { KitPdfAction, KitPdfFailure } from '@dominevo/viewer-kit'
import { FileEditor } from './FileEditor.js'
import {
  FileFailed,
  FileFrame,
  FileNoPreview,
  FileSkeleton,
  type FilePageProps,
} from './FileFrame.js'
import { FileTextView } from './FileTextView.js'
import { PDF_MAX_BYTES } from './file-limits.js'
import { problemOf } from './net-problem.js'
import { viewPath } from './net-transfer.js'
import type { OpenFiles } from './OpenFiles.js'
import { useNetT } from './use-net-t.js'

function PdfPage({ files, file }: FilePageProps): React.JSX.Element | null {
  const t = useNetT()
  const url = viewPath(file.address)
  const source = useMemo(() => ({ url }), [url])
  if (KitPdfView === undefined) return null
  const failureActions: readonly KitPdfAction[] = [
    { label: t('net.file.download'), onPress: () => files.download(file) },
    ...(files.sharing.canShare(file)
      ? [{ label: t('net.file.share'), onPress: () => files.sharing.send(file) }]
      : []),
  ]
  // The kit has its own words for a damaged file; a refusal of the machine has the app's.
  const failureText = (failure: KitPdfFailure): string | undefined => {
    if (failure.why !== 'unreachable' || failure.reason === null) return undefined
    const { cause, bodyKey } = problemOf('openFile', failure.reason, null)
    return cause === 'other' ? undefined : t(bodyKey)
  }
  return (
    <View style={styles.fill}>
      <KitPdfView
        source={source}
        maxBytes={PDF_MAX_BYTES}
        webLinks
        failureActions={failureActions}
        failureText={failureText}
        testID="net-file-pdf"
      />
    </View>
  )
}

export function FileScreen({
  files,
  belowBar,
}: {
  readonly files: OpenFiles
  readonly belowBar?: React.ReactNode
}): React.JSX.Element | null {
  const { state, editor } = files
  if (state === null) return null
  const page: FilePageProps = { files, file: state.file, belowBar }
  if (editor !== null) return <FileEditor {...page} store={editor} />
  const { view } = state
  switch (view.view) {
    case 'text':
    case 'probe':
      return <FileTextView key={state.file.address.path} {...page} plan={view} />
    case 'asking':
      return (
        <FileFrame {...page}>
          <FileSkeleton />
        </FileFrame>
      )
    case 'pdf':
      return (
        <FileFrame {...page}>
          <PdfPage {...page} />
        </FileFrame>
      )
    case 'none':
      return (
        <FileFrame {...page}>
          <FileNoPreview files={files} file={state.file} none={view.none} />
        </FileFrame>
      )
    case 'failed':
      return (
        <FileFrame {...page} bare>
          <FileFailed reason={view.reason} detail={view.detail} onRetry={files.retry} />
        </FileFrame>
      )
    case 'image':
    case 'video':
    case 'audio':
      return null
  }
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
