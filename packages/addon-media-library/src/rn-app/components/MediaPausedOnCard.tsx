/**
 * MediaPausedOnCard — on a title's own page when it was last watched on ANOTHER device of the
 * same person: "Paused on <device> at 41:07 · yesterday at 22:14" and "Continue here", which
 * plays on this device from that second. The sibling of `MediaCastBanner` (a title running on a
 * TV now), which speaks instead while it applies. Nothing here steers the other device.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { pausedWhen, type PausedElsewhere } from '../media-continuity.js'
import { formatClock } from '../media-progress.js'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaDevice } from '../use-media-device.js'
import { useMediaT } from '../use-media-t.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'

export interface MediaPausedOnCardProps {
  readonly paused: PausedElsewhere
  /** Play on this device from where the other one stopped. */
  readonly onContinue: () => void
}

export function MediaPausedOnCard({
  paused,
  onContinue,
}: MediaPausedOnCardProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const { computer } = useMediaDevice()
  const locale = useMediaLanguage()
  const position = formatClock(paused.positionMs)
  const where =
    paused.deviceName === null
      ? t('media.paused.onAnother', { position })
      : t('media.paused.on', { name: paused.deviceName, position })
  const when = pausedWhen(paused.updatedAt, Date.now(), locale)
  return (
    <View
      testID="media-paused-on"
      style={[styles.card, { borderColor: colors.border, backgroundColor: colors.surface }]}
    >
      <View style={styles.where}>
        <Icon name="pause" size={18} color={colors.foregroundMuted} />
        <View style={styles.texts}>
          <Text style={[styles.text, TABULAR, { color: colors.foreground }]}>{where}</Text>
          <Text style={[styles.when, TABULAR, { color: colors.foregroundMuted }]}>
            {t(when.key, when.values)}
          </Text>
        </View>
      </View>
      <MediaOutlineButton
        icon={computer ? 'monitor' : 'smartphone'}
        label={t('media.cast.continueHere')}
        testID="media-paused-continue"
        onPress={onContinue}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.md,
    padding: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  where: { flex: 1, minWidth: 180, flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  texts: { flex: 1, gap: SPACING.xs },
  text: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  when: { fontSize: TYPOGRAPHY.size.sm },
})
