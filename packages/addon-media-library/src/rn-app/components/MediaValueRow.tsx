/**
 * MediaValueRow — a settings row that says something under its name and has a value at its end. It is
 * the kit's `Row`; a viewer from before the kit had one draws the menu row, with the line under it.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { MenuRow, Row, useKitTheme } from '@dominevo/viewer-kit'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'

export interface MediaValueRowProps {
  readonly label: string
  /** `null`: nothing to say under the name. */
  readonly line: string | null
  readonly value: string
  readonly onPress: () => void
  readonly last?: boolean
  readonly testID?: string
}

export function MediaValueRow({
  label,
  line,
  value,
  onPress,
  last = false,
  testID,
}: MediaValueRowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const id = testID === undefined ? {} : { testID }
  if (Row !== undefined)
    return (
      <Row
        {...id}
        label={label}
        {...(line === null ? {} : { description: line })}
        value={value}
        last={last}
        onPress={onPress}
      />
    )
  const muted = { color: colors.foregroundMuted }
  return (
    <View>
      <MenuRow
        {...id}
        label={label}
        trailing={<Text style={[styles.value, muted]}>{value}</Text>}
        onPress={onPress}
      />
      {line === null ? null : <Text style={[styles.line, muted]}>{line}</Text>}
    </View>
  )
}

const styles = StyleSheet.create({
  value: { fontSize: TYPOGRAPHY.size.md },
  line: {
    fontSize: TYPOGRAPHY.size.sm,
    paddingHorizontal: SPACING.xl,
    paddingBottom: SPACING.md,
  },
})
