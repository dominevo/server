/** PhotoView — one photo of the person, from this phone; without it, an empty frame that says so to a screen reader. */
import { Icon, SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import { Image } from 'expo-image'
import React, { useContext } from 'react'
import { StyleSheet, View, type ViewStyle } from 'react-native'
import type { ChatPhoto } from './chat-model.js'
import { ICON, RADIUS } from './tokens.js'
import { useChatText } from './use-chat-text.js'
import { PhotoViewsContext } from './use-photo-views.js'

export interface PhotoViewProps {
  readonly photo: ChatPhoto
  /** Its size. */
  readonly frame: ViewStyle
  /** Which of how many. */
  readonly index: number
  readonly count: number
}

export function PhotoView({ photo, frame, index, count }: PhotoViewProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const views = useContext(PhotoViewsContext)
  const place = views.of(photo.id)
  const uri = place?.state === 'here' ? place.uri : null
  const name = text('chat.photo.one', { n: index + 1, count })
  const label = place === undefined || uri !== null ? name : `${name}, ${text('chat.photo.away')}`
  return (
    <View
      testID="chat-photo"
      accessible
      accessibilityLabel={label}
      style={[
        styles.frame,
        frame,
        { backgroundColor: colors.backgroundElevated, borderColor: colors.border },
      ]}
    >
      {uri === null ? null : (
        <Image
          source={{ uri }}
          recyclingKey={uri}
          cachePolicy="memory"
          contentFit="cover"
          accessibilityIgnoresInvertColors
          style={styles.fill}
          onError={() => views.failed(photo.id, uri)}
        />
      )}
      {place === undefined ? <SkeletonBox style={styles.fill} /> : null}
      {place !== undefined && uri === null ? (
        <Icon name="image-off" size={ICON.lg} color={colors.foregroundMuted} />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  frame: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 0 },
})
