/**
 * MediaPlayerWaiting — said over the picture while the file has not come yet, so a black page is never
 * mistaken for a player that did nothing. It sits under the play button and takes no touch.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import * as ViewerKit from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { useMediaT } from './use-media-t.js'

const { useKitTheme } = ViewerKit

const STRIP_WIDTH = 120
const STRIP_HEIGHT = 3
/** Clear of the play button, which stands in the middle when the controls are up. */
const BELOW_CENTRE = 56

export function MediaPlayerWaiting({
  visible,
}: {
  readonly visible: boolean
}): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  if (!visible) return null
  // Absent on an older viewer: the words are enough there.
  const { ProgressStrip } = ViewerKit
  return (
    <View pointerEvents="none" style={styles.layer} testID="media-player-waiting">
      <View style={[styles.pill, { backgroundColor: withAlpha(colors.mediaBlack, 0.55) }]}>
        <Text style={[styles.text, { color: colors.onPicture }]}>{t('media.player.waiting')}</Text>
        {ProgressStrip === undefined ? null : (
          <View style={styles.strip}>
            <ProgressStrip
              progress={{ kind: 'unknown' }}
              width={STRIP_WIDTH}
              height={STRIP_HEIGHT}
              color={colors.primary}
              trackColor={withAlpha(colors.onPicture, 0.25)}
            />
          </View>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    marginTop: BELOW_CENTRE,
    alignItems: 'center',
  },
  pill: {
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.lg,
  },
  strip: { width: STRIP_WIDTH, borderRadius: RADIUS.pill, overflow: 'hidden' },
  text: { fontSize: TYPOGRAPHY.size.md },
})
