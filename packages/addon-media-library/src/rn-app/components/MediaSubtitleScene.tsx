/** MediaSubtitleScene — a picture to try a look on: a sunset over two hills, with a line over it. */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import { MediaSubtitleText } from '../MediaSubtitleText.js'
import { SUBTITLE_SCENE, type SubtitleLook } from '../media-subtitle-look.js'
import { RADIUS, SPACING } from '../media-tokens.js'

export interface MediaSubtitleSceneProps {
  readonly look: SubtitleLook
  readonly lines: readonly string[]
  readonly height: number
  /** The size of the text at 100 %. */
  readonly fontSize: number
  readonly testID?: string
}

export function MediaSubtitleScene({
  look,
  lines,
  height,
  fontSize,
  testID,
}: MediaSubtitleSceneProps): React.JSX.Element {
  return (
    <View testID={testID} style={[styles.scene, { height }]}>
      <LinearGradient
        colors={SUBTITLE_SCENE.sky}
        locations={SUBTITLE_SCENE.skyStops}
        style={StyleSheet.absoluteFill}
      />
      <View style={[styles.sun, { backgroundColor: SUBTITLE_SCENE.sun }]} />
      <View style={[styles.near, { backgroundColor: SUBTITLE_SCENE.hillNear }]} />
      <View style={[styles.far, { backgroundColor: SUBTITLE_SCENE.hillFar }]} />
      <View pointerEvents="none" style={[styles.text, { bottom: (height * look.height) / 100 }]}>
        <MediaSubtitleText
          lines={lines.map((text) => [{ text }])}
          look={look}
          fontSize={(fontSize * look.size) / 100}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  scene: { overflow: 'hidden', borderRadius: RADIUS.xl, alignSelf: 'stretch' },
  sun: {
    position: 'absolute',
    width: '22%',
    aspectRatio: 1,
    borderRadius: RADIUS.pill,
    left: '62%',
    top: '22%',
  },
  near: {
    position: 'absolute',
    left: '-10%',
    width: '75%',
    height: '60%',
    top: '62%',
    borderRadius: RADIUS.pill,
  },
  far: {
    position: 'absolute',
    left: '40%',
    width: '80%',
    height: '60%',
    top: '70%',
    borderRadius: RADIUS.pill,
  },
  text: { position: 'absolute', left: SPACING.xs, right: SPACING.xs },
})
