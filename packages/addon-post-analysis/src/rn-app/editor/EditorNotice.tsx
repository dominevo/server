/** A one-line state for an editor route: loading, missing, unknown section. */
import React from 'react'
import { useKitTheme } from '@dominevo/viewer-kit'
import { ActivityIndicator, Text, View } from 'react-native'

import { SPACING } from '../nc-tokens.js'

export function EditorNotice({ message }: { readonly message?: string }) {
  const { colors } = useKitTheme()
  return (
    <View style={{ paddingVertical: SPACING['3xl'], alignItems: 'center' }}>
      {message === undefined ? (
        <ActivityIndicator size="small" color={colors.foregroundSubtle} />
      ) : (
        <Text
          style={{
            color: colors.foregroundSubtle,
            fontSize: 14,
            textAlign: 'center',
            lineHeight: 20,
          }}
        >
          {message}
        </Text>
      )}
    </View>
  )
}
