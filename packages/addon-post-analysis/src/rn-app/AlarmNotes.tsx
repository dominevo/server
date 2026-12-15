/**
 * AlarmNotes — the small text pieces the Alarm page says things with: a one-line note in a tone, a failed read
 * with its way out, and the failed sensors read said ONCE for the whole page. Tokens from the kit's theme.
 */
import React from 'react'
import { Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { ActionButton } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export interface AlarmNoteProps {
  readonly text: string
  readonly tone?: 'muted' | 'warning' | 'danger'
  readonly testID?: string
}

export function AlarmNote({ text, tone = 'muted', testID }: AlarmNoteProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const color =
    tone === 'warning' ? colors.warning : tone === 'danger' ? colors.danger : colors.foregroundSubtle
  return (
    <Text
      testID={testID}
      style={{ color, fontSize: TYPOGRAPHY.size.sm, lineHeight: TYPOGRAPHY.size.md + SPACING.sm }}
    >
      {text}
    </Text>
  )
}

/** A failed read, said in words, with the way out. */
export function RetryNote({
  text,
  onRetry,
  testID,
  tone = 'danger',
}: {
  readonly text: string
  readonly onRetry: () => void
  readonly testID?: string
  readonly tone?: 'warning' | 'danger'
}): React.JSX.Element {
  const t = useNcT()
  return (
    <View testID={testID} style={{ gap: SPACING.sm, alignItems: 'flex-start' }}>
      <AlarmNote text={text} tone={tone} />
      <ActionButton label={t('v2.nc.alarm.retry')} onPress={onRetry} />
    </View>
  )
}

/** The failed sensors read: one read for every mode's table, so it is drawn above the cards, not inside each. */
export function SensorsFailedNote({ onRetry }: { readonly onRetry: () => void }): React.JSX.Element {
  const t = useNcT()
  return <RetryNote testID="alarm-sensors-failed" tone="warning" text={t('v2.nc.alarm.table.sensorsFailed')} onRetry={onRetry} />
}

export function Padded({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return <View style={{ padding: SPACING.xl, gap: SPACING.sm }}>{children}</View>
}
