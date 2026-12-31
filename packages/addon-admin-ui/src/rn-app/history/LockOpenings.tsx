/** The latest records of a lock's openings: who, where the hub says it, and when. */
import type { DeviceTile, DeviceTransition } from '@dominevo/types'
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Text, View } from 'react-native'
import { useWords } from '../words'
import { Quiet, Unread } from './read-state'
import { useOpenings } from './use-history'

interface LockOpeningsProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly language: string
}

const WHEN: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
}

/** What happened, in the words of who did it; an opening nobody is named for says only that. */
function useSaid(): (one: DeviceTransition) => string {
  const text = useWords()
  return ({ actor, command }) => {
    if (command !== undefined) {
      const who = actor.kind === 'user' ? actor.username : text('dashboardsApp.openings.automation')
      const kind = command.method === 'open' ? 'released' : 'sent'
      return text(`dashboardsApp.openings.${kind}`, { who })
    }
    const principal = actor.kind === 'device' ? actor.principal : undefined
    const ref = principal?.userRef
    const who = principal?.name || (ref ? text('dashboardsApp.openings.user', { ref }) : undefined)
    return who === undefined
      ? text('dashboardsApp.openings.opened')
      : text('dashboardsApp.openings.openedBy', { who })
  }
}

export function LockOpenings({ deviceId, tile, language }: LockOpeningsProps): ReactElement | null {
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const said = useSaid()
  const { data, error, refetch } = useOpenings(deviceId, tile)
  // This hub keeps no such history: there is nothing to speak of.
  if (data === null) return null
  return (
    <View style={{ gap: spacing.sm }}>
      <Text
        accessibilityRole="header"
        style={{
          color: colors.foreground,
          fontSize: typography.size.md,
          fontWeight: typography.weight.bold,
        }}
      >
        {text('dashboardsApp.openings.title')}
      </Text>
      {data === undefined ? (
        <Unread error={error} onRetry={() => void refetch()} />
      ) : data.openings.length === 0 ? (
        <Quiet>{text(`dashboardsApp.openings.${data.more ? 'noneRecent' : 'none'}`)}</Quiet>
      ) : (
        <>
          <Quiet>{text('dashboardsApp.openings.shown', { count: data.openings.length })}</Quiet>
          {data.openings.map((one) => (
            <View
              key={one.id}
              testID="opening"
              style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}
            >
              <Text
                style={{ color: colors.foreground, fontSize: typography.size.sm, flexShrink: 1 }}
              >
                {said(one)}
              </Text>
              <Text style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}>
                {new Intl.DateTimeFormat(language, WHEN).format(one.at)}
              </Text>
            </View>
          ))}
        </>
      )}
    </View>
  )
}
