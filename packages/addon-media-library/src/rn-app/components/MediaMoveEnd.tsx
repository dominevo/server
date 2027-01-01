/** How the last move of a title ended: the state, why, and the files that stayed. */
import React from 'react'
import type { MediaMoveStatus } from '@dominevo/types'
import { Section } from '@dominevo/viewer-kit'
import { useMediaT } from '../use-media-t.js'
import { MediaPageNote } from './MediaPageNote.js'
import { MediaValueRow } from './MediaValueRow.js'

export function MediaMoveEnd({ status }: { readonly status: MediaMoveStatus }): React.JSX.Element {
  const t = useMediaT()
  const kept = status.keptFiles
  const word = status.state === 'done' && status.filesKept > 0 ? 'some-kept' : status.state
  return (
    <>
      <Section title={t('media.files.ended.section')}>
        <MediaValueRow
          testID="media-folder-ended"
          label={t(`media.files.ended.${word}`)}
          line={t('media.files.ended.files', {
            done: status.filesDone,
            total: status.filesTotal,
          })}
          last
        />
      </Section>
      {status.reason === null ? null : (
        <MediaPageNote
          tone={status.state === 'failed' ? 'danger' : 'muted'}
          text={t(`media.files.refusal.${status.reason}`)}
        />
      )}
      {kept.length === 0 ? null : (
        <Section title={t('media.files.ended.kept', { count: status.filesKept })}>
          {kept.map((file, index) => (
            <MediaValueRow
              key={`${file.name}:${file.reason}`}
              label={file.name}
              line={t(`media.files.refusal.${file.reason}`)}
              wrap
              last={index === kept.length - 1}
            />
          ))}
        </Section>
      )}
    </>
  )
}
