/**
 * MediaValueRow — a settings row that says something under its name and has a value at its end. It is
 * the kit's `Row`; a viewer from before the kit had one draws the menu row, with the line under it.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Icon, MenuRow, Row, useKitTheme } from '@dominevo/viewer-kit'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'

export interface MediaValueRowProps {
  readonly label: string
  /** `null`: nothing to say under the name. */
  readonly line: string | null
  readonly value?: string
  /** Drawn at the end in the value's place (and in the chevron's). */
  readonly right?: React.ReactNode
  /** Absent: the row says something and opens nothing. */
  readonly onPress?: () => void
  /** A row that removes something: in the danger colour, with no chevron. */
  readonly danger?: boolean
  /** One option of a single choice: trailed by a check when it is the chosen one. */
  readonly checked?: boolean
  /** The name stays whole, on as many lines as it takes (a path). */
  readonly wrap?: boolean
  /** A catalog icon before the name. */
  readonly icon?: string
  /** A mark before the name (a status dot), in the icon's place. Only the kit's `Row` draws it. */
  readonly leading?: React.ReactNode
  readonly last?: boolean
  readonly testID?: string
}

export function MediaValueRow({
  label,
  line,
  value,
  right,
  onPress,
  danger = false,
  checked,
  wrap = false,
  icon,
  leading,
  last = false,
  testID,
}: MediaValueRowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const id = testID === undefined ? {} : { testID }
  const option = checked === undefined ? {} : { checked }
  if (Row !== undefined)
    return (
      <Row
        {...id}
        label={label}
        {...(line === null ? {} : { description: line })}
        {...(value === undefined ? {} : { value })}
        {...(right === undefined ? {} : { right })}
        {...(onPress === undefined ? {} : { onPress })}
        {...(danger ? { danger: true, action: true } : {})}
        {...option}
        {...(wrap ? { wrap: true } : {})}
        {...(icon === undefined ? {} : { icon })}
        {...(leading === undefined ? {} : { leading })}
        last={last}
      />
    )
  const muted = { color: colors.foregroundMuted }
  return (
    <View>
      <MenuRow
        {...id}
        label={label}
        {...(icon === undefined ? {} : { icon })}
        {...(danger ? { destructive: true } : {})}
        {...(checked === undefined ? {} : { selected: checked })}
        trailing={
          right ??
          (checked === true ? (
            <Icon name="check" size={CHECK} color={colors.primary} />
          ) : value === undefined ? null : (
            <Text style={[styles.value, muted]}>{value}</Text>
          ))
        }
        onPress={onPress ?? NOTHING}
      />
      {line === null ? null : <Text style={[styles.line, muted]}>{line}</Text>}
    </View>
  )
}

const CHECK = 18
const NOTHING = (): void => undefined

const styles = StyleSheet.create({
  value: { fontSize: TYPOGRAPHY.size.md },
  line: {
    fontSize: TYPOGRAPHY.size.sm,
    paddingHorizontal: SPACING.xl,
    paddingBottom: SPACING.md,
  },
})
