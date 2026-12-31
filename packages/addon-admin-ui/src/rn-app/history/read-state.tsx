/** A read of the history that has nothing to show yet: on its way, failed, not for this person, or the hub away. */
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Text, View } from 'react-native'
import { useHubConnected } from '../../dashboards/data/host'
import { Button } from '../kit-parts'
import { useWords } from '../words'

const codeOf = (from: unknown, key: string): unknown =>
  typeof from === 'object' && from !== null ? Reflect.get(from, key) : undefined

const refused = (error: unknown): boolean =>
  codeOf(error, 'code') === 'FORBIDDEN' || codeOf(codeOf(error, 'data'), 'code') === 'FORBIDDEN'

export function Quiet({ children }: { readonly children: string }): ReactElement {
  const { colors, typography } = useKitTheme()
  return (
    <Text
      style={{ color: colors.foregroundMuted, fontSize: typography.size.sm, textAlign: 'center' }}
    >
      {children}
    </Text>
  )
}

interface UnreadProps {
  /** `null` while it is on its way. */
  readonly error: unknown
  readonly onRetry: () => void
}

export function Unread({ error, onRetry }: UnreadProps): ReactElement {
  const { spacing } = useKitTheme()
  const text = useWords()
  // Nothing is on its way from a hub that is not there.
  const connected = useHubConnected()
  if (!connected) return <Quiet>{text('dashboardsApp.history.away')}</Quiet>
  if (error === null) return <Quiet>{text('dashboardsApp.history.reading')}</Quiet>
  if (refused(error)) return <Quiet>{text('dashboardsApp.history.refused')}</Quiet>
  return (
    <View style={{ gap: spacing.sm }}>
      <Quiet>{text('dashboardsApp.history.failed')}</Quiet>
      <Button label={text('dashboardsApp.command.retry')} kind="secondary" onPress={onRetry} />
    </View>
  )
}
