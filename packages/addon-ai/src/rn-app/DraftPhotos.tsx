/** DraftPhotos — the photos about to be sent, above the field, each with a way to take it back. */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'
import type { ChatPhoto } from './chat-model.js'
import { PhotoView } from './PhotoView.js'
import { ICON, RADIUS, SPACING } from './tokens.js'
import { useChatText } from './use-chat-text.js'

export interface DraftPhotosProps {
  readonly photos: readonly ChatPhoto[]
  /** One more is being made ready. */
  readonly adding: boolean
  readonly onRemove: (id: string) => void
}

export function DraftPhotos({ photos, adding, onRemove }: DraftPhotosProps): React.JSX.Element {
  const { colors, mode } = useKitTheme()
  const text = useChatText()
  return (
    <View testID="chat-draft-photos" style={styles.root}>
      {photos.map((photo, index) => (
        <View key={photo.id}>
          <PhotoView photo={photo} frame={styles.thumb} index={index} count={photos.length} />
          <Pressable
            testID="chat-photo-remove"
            accessibilityRole="button"
            accessibilityLabel={text('chat.photo.remove', { n: index + 1 })}
            hitSlop={(HIT - CROSS) / 2}
            onPress={() => onRemove(photo.id)}
            style={[
              styles.cross,
              // The page's colours the other way round, seen on any photo; the edge parts it from one as light or dark.
              { backgroundColor: colors.foreground, borderColor: colors.background },
            ]}
          >
            <Icon name="x" size={ICON.sm} color={colors.background} />
          </Pressable>
        </View>
      ))}
      {adding ? (
        <View
          testID="chat-photo-adding"
          accessible
          accessibilityLabel={text('chat.photo.adding')}
          aria-live="polite"
          style={[
            styles.thumb,
            styles.wait,
            { backgroundColor: mode === 'dark' ? colors.neutralFill : colors.border },
          ]}
        >
          <ActivityIndicator size="small" color={colors.foreground} />
        </View>
      ) : null}
    </View>
  )
}

const THUMB = 64
const CROSS = 24
const HIT = 40

const styles = StyleSheet.create({
  root: { flexDirection: 'row', gap: SPACING.lg, paddingTop: SPACING.sm },
  thumb: { width: THUMB, height: THUMB },
  wait: { borderRadius: RADIUS.xl, alignItems: 'center', justifyContent: 'center' },
  cross: {
    position: 'absolute',
    top: -SPACING.md,
    right: -SPACING.md,
    width: CROSS,
    height: CROSS,
    borderWidth: 1,
    borderRadius: CROSS / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
