/** FileTextView — a text or a log: the kit's plain text view over what `use-text-file` has read of it. */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { EmptyState, LogView } from '@dominevo/viewer-kit'
import {
  FileFailed,
  FileFrame,
  FileNoPreview,
  FileSkeleton,
  type FilePageProps,
} from './FileFrame.js'
import type { PreviewPlan } from './file-kind.js'
import type { Translate } from './i18n/index.js'
import { formatSize } from './net-model.js'
import { SPACING } from './net-tokens.js'
import { canEditText, followRule, heldPart, textNote } from './open-file.js'
import type { ReadyText } from './text-reader.js'
import { canLoadEarlier } from './text-window.js'
import { useNetT } from './use-net-t.js'
import { useTextFile } from './use-text-file.js'

function partOf(text: ReadyText, t: Translate): string | undefined {
  const held = heldPart(text.window)
  if (held === null) return undefined
  const part = t('net.text.part', { count: held.megabytes, size: formatSize(held.size) ?? '' })
  return held.full ? t('net.text.partFull', { part }) : part
}

export function FileTextView({
  files,
  file,
  belowBar,
  plan,
}: FilePageProps & {
  readonly plan: Extract<PreviewPlan, { readonly view: 'text' | 'probe' }>
}): React.JSX.Element {
  const t = useNetT()
  const markup = plan.view === 'text' && plan.markup
  const rule = followRule(plan, file.size)
  const { text, following, setFollowing, loadEarlier, retry } = useTextFile({
    file,
    probe: plan.view === 'probe',
    grows: rule.offered,
    follow: rule.on,
  })

  const body = (): React.JSX.Element => {
    switch (text.phase) {
      case 'loading':
        return <FileSkeleton />
      case 'failed':
        return <FileFailed reason={text.reason} detail={text.detail} onRetry={retry} />
      case 'none':
        return <FileNoPreview files={files} file={file} none={text.none} />
      case 'ready': {
        const part = partOf(text, t)
        const note = textNote(file, text, markup)
        return (
          <View style={styles.text}>
            <LogView
              key={text.run}
              mode="plain"
              lines={text.lines}
              followable={rule.offered}
              initialFollow={following}
              openAtEnd={text.window.from > 0}
              onFollowChange={setFollowing}
              {...(part === undefined ? {} : { partLabel: part })}
              hasEarlier={canLoadEarlier(text.window)}
              loadingEarlier={text.loadingEarlier}
              onLoadEarlier={loadEarlier}
              {...(note === null
                ? {}
                : { note: { icon: note.icon, text: note.keys.map((key) => t(key)).join(' ') } })}
              empty={<EmptyState icon="file-text" title={t('net.text.empty')} />}
              testID="net-file-text"
            />
          </View>
        )
      }
    }
  }
  return (
    <FileFrame
      files={files}
      file={file}
      belowBar={belowBar}
      canEdit={text.phase === 'ready' && canEditText(file, text)}
      bare={text.phase === 'failed'}
    >
      {body()}
    </FileFrame>
  )
}

const styles = StyleSheet.create({
  text: {
    flex: 1,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xl,
  },
})
