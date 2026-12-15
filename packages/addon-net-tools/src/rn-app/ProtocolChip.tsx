/**
 * ProtocolChip — the per-protocol mark of a host row and a connection row: a rounded square with a tinted
 * background and the protocol's name in the tone's own colour. The tint and the ink are the kit's fill /
 * on-fill token pair of the tone (`net-chip.ts` picks the tone); a host that offers nothing yet draws the
 * monitor glyph on the muted pair.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme, type ColorTokens } from '@dominevo/viewer-kit'
import { chipLabel, chipTone, type ChipKind, type ChipTone } from './net-chip.js'
import { CONTROL, ICON, RADIUS, SPACING, TYPOGRAPHY } from './net-tokens.js'

function palette(
  colors: ColorTokens,
  tone: ChipTone,
): { readonly fill: string; readonly on: string } {
  switch (tone) {
    case 'primary':
      return { fill: colors.primaryFill, on: colors.primaryOn }
    case 'info':
      return { fill: colors.infoFill, on: colors.infoOn }
    case 'success':
      return { fill: colors.successFill, on: colors.successOn }
    case 'danger':
      return { fill: colors.dangerFill, on: colors.dangerOn }
    default:
      return { fill: colors.neutralFill, on: colors.neutralOn }
  }
}

export function ProtocolChip({
  kind,
  failed = false,
}: {
  readonly kind: ChipKind
  readonly failed?: boolean
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const { fill, on } = palette(colors, chipTone(kind, failed))
  const label = chipLabel(kind)
  return (
    <View style={[styles.chip, { backgroundColor: fill }]} accessibilityLabel={label ?? undefined}>
      {label === null ? (
        <Icon name="monitor" size={ICON.md} color={on} />
      ) : (
        <Text style={[styles.label, { color: on }]} numberOfLines={1}>
          {label}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  chip: {
    minWidth: CONTROL.md,
    height: CONTROL.md,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold },
})
