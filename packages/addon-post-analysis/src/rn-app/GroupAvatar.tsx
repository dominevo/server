/**
 * GroupAvatar — a group's face: its image, or its glyph on its colour, or the first letter of its name when it chose
 * neither. The image is an artifact any signed-in person may read (D1196), drawn with the hub address and the
 * credential of the host; until it loads, and when it is gone or refused, the glyph (or the letter) stands.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View, Image } from 'react-native'
import { Icon, useKitTheme, useAuthHeaders, useHubUrl } from '@dominevo/viewer-kit'
import { GLYPH_ICONS, isLightColor, type GroupLook } from './groups-model.js'
import { TYPOGRAPHY } from './nc-tokens.js'
import { artifactReadPath } from './nc-artifact-thumb.js'

/** Under this size a letter fills more of the circle, or it cannot be read. */
const SMALL = 24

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
  const [shown, setShown] = useState<string | null>(null)
  const [broken, setBroken] = useState<string | null>(null)
  const imageId = look.imageId === broken ? null : look.imageId
  const letter = name.trim().charAt(0).toUpperCase()
  const drawn = imageId !== null && shown === imageId
  const pale = look.color !== null && isLightColor(look.color)
  const ink =
    look.color === null ? colors.primaryForeground : pale ? colors.mediaBlack : colors.onPicture
  const circle = { width: size, height: size, borderRadius: size / 2 }
  return (
    <View
      style={[
        styles.root,
        circle,
        { backgroundColor: drawn ? colors.surface : (look.color ?? colors.primary) },
        // A pale colour has no edge of its own on a pale page.
        !drawn && pale
          ? { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }
          : null,
      ]}
    >
      {drawn ? null : look.glyph === null && letter !== '' ? (
        <Text
          style={[styles.initial, { color: ink, fontSize: size * (size < SMALL ? 0.6 : 0.42) }]}
        >
          {letter}
        </Text>
      ) : (
        <Icon
          name={look.glyph === null ? 'users' : GLYPH_ICONS[look.glyph]}
          size={size * (size < SMALL ? 0.65 : 0.5)}
          color={ink}
        />
      )}
      {imageId === null ? null : (
        <GroupImage
          key={imageId}
          imageId={imageId}
          size={size}
          onLoad={() => setShown(imageId)}
          onError={() => setBroken(imageId)}
        />
      )}
    </View>
  )
}

function GroupImage({
  imageId,
  size,
  onLoad,
  onError,
}: {
  readonly imageId: string
  readonly size: number
  readonly onLoad: () => void
  readonly onError: () => void
}): React.JSX.Element {
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const uri = hubUrl(artifactReadPath(imageId))
  const headers = authHeaders(uri)
  return (
    <Image
      source={{ uri, ...(headers === undefined ? {} : { headers }) }}
      style={[styles.image, { width: size, height: size, borderRadius: size / 2 }]}
      resizeMode="cover"
      onLoad={onLoad}
      onError={onError}
      accessibilityIgnoresInvertColors
    />
  )
}

const styles = StyleSheet.create({
  root: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  image: { position: 'absolute', top: 0, left: 0 },
  initial: { fontWeight: TYPOGRAPHY.weight.bold },
})
