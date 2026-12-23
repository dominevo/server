/** TalkingOverlay — the dim over the page while the floor is asked for or held: who is being talked to, and what to do. */

import { Icon, type KitWalkie, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useIntercomText } from './use-intercom-text.js'

export function TalkingOverlay({
  talk,
}: {
  readonly talk: KitWalkie['talk']
}): React.JSX.Element | null {
  const t = useIntercomText()
  const { colors } = useKitTheme()
  if (talk.phase !== 'starting' && talk.phase !== 'talking') return null
  return (
    <View
      pointerEvents="none"
      testID="intercom-talking"
      style={[styles.overlay, { backgroundColor: colors.scrim }]}
    >
      <View style={[styles.card, { backgroundColor: colors.backgroundElevated }]}>
        <Icon name="mic" size={36} color={colors.primary} />
        <Text
          style={{ color: colors.foreground, fontSize: TYPOGRAPHY.size.lg, textAlign: 'center' }}
        >
          {t('v2.intercom.talkingTo', { name: talk.target.name })}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: TYPOGRAPHY.size.sm }}>
          {talk.phase === 'starting' ? t('v2.intercom.starting') : t('v2.intercom.releaseToStop')}
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    alignItems: 'center',
    gap: SPACING.lg,
    padding: SPACING['2xl'],
    borderRadius: RADIUS.xl,
    minWidth: 240,
  },
})
