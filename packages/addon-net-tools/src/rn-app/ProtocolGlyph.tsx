/**
 * ProtocolGlyph — the mark of a share protocol: our own simple glyph from the app's icon catalog, with the
 * protocol's name beside it. These are open protocols with no owner mark, so no third-party artwork is drawn.
 * `ProtocolChoice` is the selector's option: the same glyph, selectable, or disabled with a reason when no
 * backend serves the protocol yet.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { PROTOCOL_ICON } from './net-share.js'
import type { NetShareProtocol } from './net-schemas.js'
import { ICON, RADIUS, SPACING, TYPOGRAPHY } from './net-tokens.js'

export const protocolName = (protocol: NetShareProtocol): string => protocol.toUpperCase()

export function ProtocolGlyph({
  protocol,
  color,
  withName = false,
}: {
  readonly protocol: NetShareProtocol
  readonly color?: string
  readonly withName?: boolean
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const ink = color ?? colors.foregroundMuted
  return (
    <View style={styles.row} accessibilityLabel={protocolName(protocol)}>
      <Icon name={PROTOCOL_ICON[protocol]} size={ICON.md} color={ink} />
      {withName ? (
        <Text style={[styles.name, { color: ink }]}>{protocolName(protocol)}</Text>
      ) : null}
    </View>
  )
}

/** A glyph with a word beside it, for a connection that is not a share (the terminal). */
export function GlyphLabel({
  icon,
  text,
}: {
  readonly icon: string
  readonly text: string
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.row} accessibilityLabel={text}>
      <Icon name={icon} size={ICON.md} color={colors.foregroundMuted} />
      <Text style={[styles.name, { color: colors.foregroundMuted }]}>{text}</Text>
    </View>
  )
}

export function ProtocolChoice({
  protocol,
  selected,
  disabled,
  onPress,
}: {
  readonly protocol: NetShareProtocol
  readonly selected: boolean
  readonly disabled: boolean
  readonly onPress: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const ink = selected
    ? colors.primaryForeground
    : disabled
      ? colors.foregroundMuted
      : colors.foreground
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={protocolName(protocol)}
      accessibilityState={{ selected, disabled }}
      style={[
        styles.choice,
        {
          backgroundColor: selected
            ? colors.primary
            : disabled
              ? colors.surfaceHover
              : colors.surface,
          borderColor: selected ? colors.primary : disabled ? colors.borderSubtle : colors.border,
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      <ProtocolGlyph protocol={protocol} color={ink} withName />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  name: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  choice: {
    minHeight: 36,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
})
