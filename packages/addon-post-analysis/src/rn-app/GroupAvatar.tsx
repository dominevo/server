/**
 * GroupAvatar — a group's face: its glyph on its colour, or the first letter of its name when it chose neither.
 * A group's uploaded image is drawn by the phone's own screens; this app draws the glyph (the cap serves no image
 * bytes to an app).
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { GLYPH_ICONS, type GroupLook } from './groups-model.js'
import { TYPOGRAPHY } from './nc-tokens.js'

export function GroupAvatar({
  look,
  name,
  size = 40,
}: {
  readonly look: GroupLook
  readonly name: string
  readonly size?: number
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const fill = look.color ?? colors.primary
  return (
    <View
      style={[
        styles.root,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: fill },
      ]}
    >
      {look.glyph === null ? (
        <Text style={[styles.initial, { color: colors.primaryForeground, fontSize: size * 0.42 }]}>
          {name.trim().charAt(0).toUpperCase()}
        </Text>
      ) : (
        <Icon name={GLYPH_ICONS[look.glyph]} size={size * 0.5} color={colors.primaryForeground} />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { alignItems: 'center', justifyContent: 'center' },
  initial: { fontWeight: TYPOGRAPHY.weight.bold },
})
