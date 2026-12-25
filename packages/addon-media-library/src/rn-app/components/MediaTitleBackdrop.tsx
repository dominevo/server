/**
 * MediaTitleBackdrop — the title's wide picture behind the head of a computer's page, faded into
 * the page; and the poster that stands beside the text.
 */
import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { useKitTheme } from '@dominevo/viewer-kit'
import { withAlpha } from '../media-tokens.js'
import { useAuthedSource } from '../use-authed-source.js'
import { useMediaUrls } from '../use-media.js'
import { MediaPoster } from './MediaPoster.js'

const HEIGHT = 380
/** How much of the page's colour lies over the picture at its top; at its foot it is all of it. */
const VEIL = 0.55

export function MediaTitleBackdrop({
  path,
}: {
  readonly path: string | null
}): React.JSX.Element | null {
  const { colors } = useKitTheme()
  const urls = useMediaUrls()
  const source = useAuthedSource(urls.resolve(path), urls.headersFor)
  if (source === null) return null
  return (
    <View style={styles.backdrop}>
      <Image
        source={source}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        cachePolicy="memory-disk"
      />
      <LinearGradient
        colors={[withAlpha(colors.background, VEIL), colors.background]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
    </View>
  )
}

/** A page this narrow gives the poster less room. */
const NARROW_PAGE = 900
const POSTER_RATIO = 1.5
export const TITLE_POSTER_WIDTH = 280
export const SERIES_POSTER_WIDTH = 238
const NARROW_POSTER_WIDTH = 180

export function titlePosterWidth(pageWidth: number, full: number): number {
  return pageWidth < NARROW_PAGE ? NARROW_POSTER_WIDTH : full
}

export interface MediaTitlePosterProps {
  readonly path: string | null
  readonly width: number
  /** What a press opens (the title's information), and how a screen reader names it. */
  readonly label: string
  readonly onPress: () => void
}

export function MediaTitlePoster({
  path,
  width,
  label,
  onPress,
}: MediaTitlePosterProps): React.JSX.Element {
  const urls = useMediaUrls()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID="media-title-poster"
      onPress={onPress}
    >
      <MediaPoster
        uri={urls.resolve(path)}
        headersFor={urls.headersFor}
        width={width}
        height={Math.round(width * POSTER_RATIO)}
      />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, height: HEIGHT },
})
