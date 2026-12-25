/**
 * MediaErrorState — the "could not load" page of a media screen: the kit's empty state in its danger
 * tone, with a Retry action.
 */
import React from 'react'
import { EmptyState } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'

export interface MediaErrorStateProps {
  readonly title: string
  readonly body?: string
  readonly onRetry: () => void
}

export function MediaErrorState({ title, body, onRetry }: MediaErrorStateProps): React.JSX.Element {
  const t = useMediaT()
  return (
    <EmptyState
      tone="danger"
      title={title}
      {...(body === undefined ? {} : { body })}
      action={{ label: t('media.common.retry'), onPress: onRetry }}
    />
  )
}
