/**
 * MediaCastBanner — on a title's own page while it runs on a TV: "Playing on <TV> · 41:07" (or "Paused on") and
 * "Continue here", which stops the TV and plays on this device from the same second.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { type CastSession, castWhereKey } from '../media-cast.js'
import { formatClock } from '../media-progress.js'
import { castPath } from '../media-routes.js'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY, withAlpha } from '../media-tokens.js'
import { useCastTargetName, useContinueHere } from '../use-cast-sheet.js'
import { useMediaDevice } from '../use-media-device.js'
import { useMediaNav } from '../use-media-nav.js'
import { useMediaT } from '../use-media-t.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'

const TINT = 0.12

export interface MediaCastBannerProps {
  readonly session: CastSession
}

export function MediaCastBanner({ session }: MediaCastBannerProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const continueHere = useContinueHere()
  const { computer } = useMediaDevice()
  const name = useCastTargetName(session.deviceId) ?? t('media.cast.tv')
  const where = [
    t(castWhereKey(session), { name }),
    session.positionMs !== null ? formatClock(session.positionMs) : null,
  ]
    .filter((part) => part !== null)
    .join(' · ')
  return (
    <View
      testID="media-cast-banner"
      style={[
        styles.banner,
        { borderColor: colors.primary, backgroundColor: withAlpha(colors.primary, TINT) },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${where}. ${t('media.cast.openRemote')}`}
        style={styles.where}
        onPress={() => nav.open(castPath(session.sessionId))}
      >
        <Icon name="cast" size={18} color={colors.primary} />
        <Text style={[styles.text, TABULAR, { color: colors.foreground }]}>{where}</Text>
      </Pressable>
      <MediaOutlineButton
        icon={computer ? 'monitor' : 'smartphone'}
        label={t('media.cast.continueHere')}
        testID="media-cast-continue"
        onPress={() => continueHere.run(session)}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.md,
    padding: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  where: { flex: 1, minWidth: 180, flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  text: { flex: 1, fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
