/**
 * Z2mUi — the three small pieces the screens of the Zigbee app share: a button, a state dot and a
 * "label, value" fact row. Drawn from the kit's theme tokens, like the viewer's own rows.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import type { NodeState } from './mesh-model.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './z2m-tokens.js'

export interface ActionButtonProps {
  readonly label: string
  readonly onPress: () => void
  readonly icon?: string
  readonly disabled?: boolean
  readonly tone?: 'primary' | 'neutral' | 'danger'
}

export function ActionButton({
  label,
  onPress,
  icon,
  disabled = false,
  tone = 'neutral',
}: ActionButtonProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const fill =
    tone === 'primary' ? colors.primary : tone === 'danger' ? colors.dangerFill : colors.surface
  const ink =
    tone === 'primary'
      ? colors.primaryForeground
      : tone === 'danger'
        ? colors.dangerOn
        : colors.foreground
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={[
        styles.button,
        { backgroundColor: fill, borderColor: colors.border, opacity: disabled ? 0.5 : 1 },
      ]}
    >
      {icon === undefined ? null : <Icon name={icon} size={16} color={ink} />}
      <Text style={[styles.buttonLabel, { color: ink }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  )
}

export function NodeStateDot({ state }: { readonly state: NodeState }): React.JSX.Element {
  const { colors } = useKitTheme()
  const color =
    state === 'online'
      ? colors.success
      : state === 'offline'
        ? colors.danger
        : colors.foregroundSubtle
  return <View style={[styles.dot, { backgroundColor: color }]} />
}

export interface FactProps {
  readonly label: string
  readonly value: string
}

export function Fact({ label, value }: FactProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.fact}>
      <Text style={[styles.factLabel, { color: colors.foregroundSubtle }]}>{label}</Text>
      <Text style={[styles.factValue, { color: colors.foreground }]} numberOfLines={2}>
        {value}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  button: {
    minHeight: 40,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
  },
  buttonLabel: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  dot: { width: 10, height: 10, borderRadius: RADIUS.pill },
  fact: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: SPACING.xl,
    paddingVertical: SPACING.sm,
  },
  factLabel: { fontSize: TYPOGRAPHY.size.sm },
  factValue: {
    flexShrink: 1,
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.medium,
    textAlign: 'right',
  },
})
