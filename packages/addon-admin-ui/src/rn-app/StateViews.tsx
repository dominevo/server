/** The screens that stand in for a dashboard. */
import { EmptyState, SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { View } from 'react-native'
import type { ReadState } from './screen-state'
import { useWords } from './words'

export function Loading(): ReactElement {
  const { spacing } = useKitTheme()
  return (
    <View style={{ padding: spacing.lg, gap: spacing.md }}>
      <SkeletonBox style={{ height: spacing['3xl'] }} />
      <SkeletonBox style={{ height: spacing['3xl'] * 4 }} />
    </View>
  )
}

const KEYS: Readonly<Record<Exclude<ReadState, 'ready' | 'loading'>, string>> = {
  away: 'away',
  'no-access': 'noAccess',
  'too-old': 'tooOld',
  failed: 'failed',
}

interface StateViewProps {
  readonly state: ReadState
  readonly onRetry: () => void
}

/** `ready` draws the skeleton too: the caller has nothing to show yet. */
export function StateView({ state, onRetry }: StateViewProps): ReactElement {
  const text = useWords()
  if (state === 'ready' || state === 'loading') return <Loading />
  const key = KEYS[state]
  const again = state === 'away' || state === 'failed'
  return (
    <EmptyState
      title={text(`dashboardsApp.${key}.title`)}
      body={text(`dashboardsApp.${key}.body`)}
      {...(again && { action: { label: text('dashboardsApp.retry'), onPress: onRetry } })}
    />
  )
}
