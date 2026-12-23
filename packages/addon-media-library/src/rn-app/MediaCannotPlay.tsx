/**
 * MediaCannotPlay — the player's page when the picture does not open: what is wrong in plain
 * words, then what does work. Drawn on the player's black, with its own Back.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { haptics, Icon, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'

const HIT = 44
const MAX_WIDTH = 420

export interface CannotPlayAction {
  readonly label: string
  readonly onPress: () => void
  readonly icon?: string
  readonly testID?: string
}

export interface MediaCannotPlayProps {
  readonly top: number
  readonly title: string
  readonly body?: string | null
  /** The action that does work (play it on a TV); drawn as the main button. */
  readonly primary?: CannotPlayAction | null
  /** Retry or Close. */
  readonly secondary: CannotPlayAction
  /** Where else it plays. */
  readonly footnotes?: readonly string[]
  readonly onClose: () => void
}

export function MediaCannotPlay({
  top,
  title,
  body = null,
  primary = null,
  secondary,
  footnotes = [],
  onClose,
}: MediaCannotPlayProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const press = (action: CannotPlayAction) => (): void => {
    haptics.tap()
    action.onPress()
  }
  return (
    <View style={[styles.page, { backgroundColor: colors.mediaBlack }]} testID="media-cannot-play">
      <View style={styles.card}>
        <Icon name="triangle-alert" size={40} color={colors.warning} />
        <Text style={[styles.title, { color: colors.onPicture }]} accessibilityRole="header">
          {title}
        </Text>
        {body === null ? null : (
          <Text style={[styles.body, { color: colors.onPicture }]}>{body}</Text>
        )}
        {primary === null ? null : (
          <Pressable
            accessibilityRole="button"
            testID={primary.testID}
            style={[styles.button, { backgroundColor: colors.primary }]}
            onPress={press(primary)}
          >
            {primary.icon === undefined ? null : (
              <Icon name={primary.icon} size={18} color={colors.primaryForeground} />
            )}
            <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>
              {primary.label}
            </Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          testID={secondary.testID}
          style={[styles.button, styles.outline, { borderColor: colors.onPicture }]}
          onPress={press(secondary)}
        >
          <Text style={[styles.buttonText, { color: colors.onPicture }]}>{secondary.label}</Text>
        </Pressable>
        {footnotes.map((line) => (
          <Text key={line} style={[styles.footnote, { color: colors.onPicture }]}>
            {line}
          </Text>
        ))}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('media.player.close')}
        onPress={onClose}
        style={[styles.close, { top: top + SPACING.md }]}
      >
        <Icon name="chevron-left" size={22} color={colors.onPicture} />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: SPACING['2xl'] },
  card: { width: '100%', maxWidth: MAX_WIDTH, alignItems: 'center', gap: SPACING.lg },
  title: {
    fontSize: TYPOGRAPHY.size.xl,
    fontWeight: TYPOGRAPHY.weight.bold,
    textAlign: 'center',
  },
  body: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20, textAlign: 'center', opacity: 0.8 },
  button: {
    alignSelf: 'stretch',
    height: 48,
    borderRadius: RADIUS.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
  },
  outline: { borderWidth: 1 },
  buttonText: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  footnote: { fontSize: TYPOGRAPHY.size.sm, textAlign: 'center', opacity: 0.6 },
  close: {
    position: 'absolute',
    left: SPACING.lg,
    width: HIT,
    height: HIT,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
