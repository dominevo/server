/** SentPhotos — the photos of a message, above its words. One keeps its shape; more of them are squares, two on a line. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React, { useContext } from 'react'
import { StyleSheet, Text, View, type ViewStyle } from 'react-native'
import type { ChatPhoto } from './chat-model.js'
import { PhotoView } from './PhotoView.js'
import { SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'
import { PhotoViewsContext } from './use-photo-views.js'

const LONGEST = 220
const SQUARE = 128
const SMALLEST = 96

function frameOf({ width, height }: ChatPhoto, alone: boolean): ViewStyle {
  if (!alone) return { width: SQUARE, height: SQUARE }
  const scale = LONGEST / Math.max(width, height)
  // A strip is cut rather than drawn as a line.
  return {
    width: Math.max(SMALLEST, Math.round(width * scale)),
    height: Math.max(SMALLEST, Math.round(height * scale)),
  }
}

export function SentPhotos({
  photos,
}: {
  readonly photos: readonly ChatPhoto[]
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const views = useContext(PhotoViewsContext)
  const states = photos.map(({ id }) => views.of(id)?.state)
  const gone = photos.filter(({ id }, at) => states[at] === 'gone' || views.unkept(id)).length
  const unread = states.includes('unread')
  const lines = photos.flatMap((_photo, at) => (at % 2 === 0 ? [photos.slice(at, at + 2)] : []))
  return (
    <View testID="chat-sent-photos" style={styles.root}>
      {lines.map((line, row) => (
        <View key={row} style={styles.line}>
          {line.map((photo, column) => (
            <PhotoView
              key={photo.id}
              photo={photo}
              frame={frameOf(photo, photos.length === 1)}
              index={row * 2 + column}
              count={photos.length}
            />
          ))}
        </View>
      ))}
      {gone === 0 && !unread ? null : (
        <Text testID="chat-photo-why" style={[styles.why, { color: colors.foregroundMuted }]}>
          {gone === 0 ? text('chat.photo.unread') : text('chat.photo.gone', { count: gone })}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { alignItems: 'flex-end', gap: SPACING.md },
  line: { flexDirection: 'row', justifyContent: 'flex-end', gap: SPACING.md },
  why: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl, textAlign: 'right' },
})
