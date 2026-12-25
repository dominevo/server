/**
 * MediaMyAgeLimit — tells the person signed in that an age limit hides titles from them. It only
 * says so: an administrator sets it. Nobody without a limit sees anything here.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Section, useKitTheme } from '@dominevo/viewer-kit'
import { hiddenLine } from '../media-age.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMyAge } from '../use-age-limits.js'
import { useMediaT } from '../use-media-t.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'

export function MediaMyAgeLimit(): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const { mine, retry } = useMyAge()
  const muted = { color: colors.foregroundMuted }
  if (mine.kind === 'none') return null
  if (mine.kind === 'pending')
    return (
      <Text style={[styles.note, muted]} testID="media-my-age-pending">
        {t('media.age.minePending')}
      </Text>
    )
  const line = hiddenLine(t, mine)
  if (mine.kind === 'failed')
    return (
      <View style={styles.failed} testID="media-my-age-failed">
        <Text style={[styles.note, muted]}>{line}</Text>
        <View style={styles.retry}>
          <MediaOutlineButton
            icon="rotate-cw"
            label={t('media.common.retry')}
            testID="media-my-age-retry"
            onPress={retry}
          />
        </View>
      </View>
    )
  return (
    <Section title={t('media.age.mineTitle')} testID="media-my-age">
      <Text style={[styles.body, { color: colors.foreground }]}>{line}</Text>
    </Section>
  )
}

const styles = StyleSheet.create({
  note: { fontSize: TYPOGRAPHY.size.sm, paddingHorizontal: SPACING.md },
  body: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20, padding: SPACING.xl },
  failed: { gap: SPACING.md },
  retry: { flexDirection: 'row', paddingHorizontal: SPACING.md },
})
