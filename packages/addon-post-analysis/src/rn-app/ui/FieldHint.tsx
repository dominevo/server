/** The muted explanatory line under a condition control. */
import React from 'react'
import { useKitTheme } from '@dominevo/viewer-kit'
import { Text } from 'react-native'

export function Hint({ text }: { readonly text: string }) {
  const { colors } = useKitTheme()
  return (
    <Text style={{ color: colors.foregroundSubtle, fontSize: 12, lineHeight: 16 }}>{text}</Text>
  )
}
