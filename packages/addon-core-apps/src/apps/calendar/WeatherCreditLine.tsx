/**
 * WeatherCreditLine — who the weather comes from, with the link the source asks for, and when the hub read it. It is
 * drawn wherever a forecast is; the words and the address are the hub's.
 */
import React from 'react'
import { Linking, StyleSheet, Text, View } from 'react-native'
import { logger, useKitTheme } from '@dominevo/viewer-kit'
import { SPACING, TYPOGRAPHY } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'
import type { WeatherCredit } from './weather-types.js'

const WEB_ADDRESS = /^https?:\/\//i

export interface WeatherCreditLineProps {
  readonly credit: WeatherCredit
  /** "upd. at 14:20", or how old it is, at the end of the line. */
  readonly updated?: string
}

export function WeatherCreditLine({ credit, updated }: WeatherCreditLineProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const { text, shortText, url } = credit
  // The name of the source inside the sentence is the link; a sentence without it is a link as a whole.
  const at = text.lastIndexOf(shortText)
  const [before, name, after] =
    at === -1 ? ['', text, ''] : [text.slice(0, at), shortText, text.slice(at + shortText.length)]
  const open = WEB_ADDRESS.test(url)
    ? (): void =>
        void Linking.openURL(url).catch((error: unknown) =>
          logger.warn('calendar', 'the page of the weather source did not open', {
            error: String(error),
          }),
        )
    : undefined
  return (
    <View style={styles.line}>
      <Text
        style={[styles.text, styles.credit, { color: colors.foregroundMuted }]}
        accessibilityRole="link"
        accessibilityLabel={t('v2.calendarApp.weather.creditLink', { credit: text })}
        onPress={open}
        testID="weather-credit"
      >
        {before}
        <Text style={styles.name}>{name}</Text>
        {after}
      </Text>
      {updated === undefined ? null : (
        <Text style={[styles.text, { color: colors.foregroundMuted }]}>{updated}</Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  // Two lines where the two do not fit beside each other.
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: SPACING.lg,
  },
  text: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.regular },
  credit: { flexShrink: 1 },
  name: { textDecorationLine: 'underline' },
})
