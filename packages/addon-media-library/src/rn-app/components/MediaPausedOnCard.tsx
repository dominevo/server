/**
 * MediaPausedOnCard — on a title's own page when it was last watched on ANOTHER device of the
 * same person. Left there: the note "Paused on <device> at 41:07 · yesterday at 22:14", and the
 * page's own "Resume at" button is the way on. Still reporting there (the hub says so): "Playing
 * on <device> · 41:07" with "Continue here", which plays on this device from that second. The
 * sibling of `MediaCastBanner` (a title running on a TV now), which speaks instead while it
 * applies. Nothing here steers the other device.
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
  /** Play on this device from where the other one is; offered while it is playing there. */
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
  const { playing } = paused
  const where =
    paused.deviceName === null
      ? t(playing ? 'media.playing.onAnother' : 'media.paused.onAnother', { position })
      : t(playing ? 'media.playing.on' : 'media.paused.on', { name: paused.deviceName, position })
  const when = pausedWhen(paused.updatedAt, Date.now(), locale)
  return (
    <View
      testID="media-paused-on"
      style={[styles.card, { borderColor: colors.border, backgroundColor: colors.surface }]}
    >
      <View style={styles.where}>
        <Icon name={playing ? 'play' : 'pause'} size={18} color={colors.foregroundMuted} />
        <View style={styles.texts}>
          <Text style={[styles.text, TABULAR, { color: colors.foreground }]}>{where}</Text>
          {playing ? null : (
            <Text style={[styles.when, TABULAR, { color: colors.foregroundMuted }]}>
              {t(when.key, when.values)}
            </Text>
          )}
        </View>
      </View>
      {playing ? (
        <MediaOutlineButton
          icon={computer ? 'monitor' : 'smartphone'}
          label={t('media.cast.continueHere')}
          testID="media-paused-continue"
          onPress={onContinue}
        />
      ) : null}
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
