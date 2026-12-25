/**
 * MediaSkeleton — the placeholder of something that is on its way. The kit's `SkeletonBox` fills its
 * parent and takes no room of its own: given a size directly, two of them lie on each other and what
 * follows is drawn over them. Here it fills a box that has the size, so placeholders stand in the
 * page exactly like what they stand for. A `SkeletonBox` with a style of its own is the mistake this
 * file exists for.
 */

import { SkeletonBox } from '@dominevo/viewer-kit'
import React from 'react'
import {
  type StyleProp,
  StyleSheet,
  Text,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native'
import { RADIUS, SPACING } from '../media-tokens.js'

export interface MediaSkeletonProps {
  /** The size of what is awaited. */
  readonly style: StyleProp<ViewStyle>
  readonly testID?: string
}

export function MediaSkeleton({ style, testID }: MediaSkeletonProps): React.JSX.Element {
  return (
    <View style={[styles.box, style]} testID={testID}>
      <SkeletonBox />
    </View>
  )
}

export interface MediaSkeletonTextProps {
  /** The style of the awaited text: its line is as high as the one that will be there. */
  readonly style: StyleProp<TextStyle>
  readonly width: number | string
}

/** One line of text on its way. */
export function MediaSkeletonText({ style, width }: MediaSkeletonTextProps): React.JSX.Element {
  return (
    <View style={{ width, maxWidth: '100%' }}>
      <Text style={style} numberOfLines={1}>
        {NO_BREAK_SPACE}
      </Text>
      <View style={styles.line}>
        <SkeletonBox />
      </View>
    </View>
  )
}

/** The numbers 0..count-1, for placeholders that repeat. */
export function skeletonKeys(count: number): readonly number[] {
  return Array.from({ length: count }, (_, index) => index)
}

/** How many things of this size it takes to fill the room, the last one cut by its edge. */
export function fillCount(room: number, size: number): number {
  return Math.max(1, Math.ceil(room / size))
}

const NO_BREAK_SPACE = '\u00a0'

const styles = StyleSheet.create({
  box: { flexShrink: 0, borderRadius: RADIUS.xl, overflow: 'hidden' },
  line: {
    position: 'absolute',
    top: SPACING.xs,
    bottom: SPACING.xs,
    left: 0,
    right: 0,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
  },
})
