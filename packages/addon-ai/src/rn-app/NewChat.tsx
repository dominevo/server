/** NewChat — a chat without a message yet: empty, except that nothing of it is kept, where nothing is. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'

export function NewChat(): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  return (
    <View style={styles.root}>
      <Text style={[styles.kept, { color: colors.foregroundMuted }]}>{text('chat.notKept')}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flexGrow: 1, justifyContent: 'flex-end' },
  kept: { textAlign: 'center', fontSize: TYPOGRAPHY.size.sm },
})
