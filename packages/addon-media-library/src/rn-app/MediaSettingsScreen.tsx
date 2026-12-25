/**
 * MediaSettingsScreen — the media surface's own settings, in two groups that say where each one
 * applies. The playback preferences are the signed-in PERSON's and the hub keeps them: they follow
 * the person to every device. The subtitle size stays on this device, because a large screen and
 * a small one want different sizes. Each applies at once (no Save / Discard).
 *
 * The rows are always there and always work. While the hub's values are not known (not answered
 * yet, or the read failed) they show this device's, one quiet line says so, and a failed read
 * offers a retry. A hub that has no per-person preferences yet says so, and the values stay on
 * this device. Only when the hub keeps them does the title say "on all your devices".
 */
import React, { useEffect, useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { SUBTITLE_SIZES, useMediaPrefsStore, type SubtitleSize } from './media-prefs-store.js'
import {
  INTRO_SKIP_MODES,
  STILL_WATCHING_OPTIONS,
  type IntroSkipMode,
} from './media-next-episode.js'
import { languageName, PREFERRED_LANGUAGES } from './media-tracks.js'
import {
  Section,
  SelectRow,
  ToggleRow,
  useKitLanguage,
  useKitTheme,
  type SelectOption,
  KitScreenScroll,
} from '@dominevo/viewer-kit'
import { MediaAdminSection } from './MediaAdminSection.js'
import { MediaMyAgeLimit } from './components/MediaMyAgeLimit.js'
import { MediaOutlineButton } from './components/MediaOutlineButton.js'
import { useMediaDevice } from './use-media-device.js'
import { useMediaHeader } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'
import { usePlaybackPrefs } from './use-playback-prefs.js'

const INTRO_SKIP_LABEL: Record<IntroSkipMode, string> = {
  off: 'media.settings.introSkipOff',
  button: 'media.settings.introSkipButton',
  auto: 'media.settings.introSkipAuto',
}
const SUBTITLE_SIZE_LABEL: Record<SubtitleSize, string> = {
  small: 'media.player.subtitleSizeSmall',
  medium: 'media.player.subtitleSizeMedium',
  large: 'media.player.subtitleSizeLarge',
}

export function MediaSettingsScreen(): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  useMediaHeader({ form: 'inner', title: t('media.settings.title') })
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <KitScreenScroll contentContainerStyle={styles.content}>
        <MediaSettingsBody />
      </KitScreenScroll>
    </View>
  )
}

/** The settings without a page of their own: the kit's Settings page draws the bar and the scroller. */
export function MediaSettingsBody(): React.JSX.Element {
  const t = useMediaT()
  const language = useKitLanguage().resolved
  const { colors } = useKitTheme()
  const { computer } = useMediaDevice()
  const prefs = usePlaybackPrefs()
  const { values, set } = prefs
  const subtitleSize = useMediaPrefsStore((s) => s.subtitleSize)
  const setSubtitleSize = useMediaPrefsStore((s) => s.setSubtitleSize)
  const hydrate = useMediaPrefsStore((s) => s.hydrate)
  const introOptions = useMemo(
    () => INTRO_SKIP_MODES.map((mode) => ({ value: mode, label: t(INTRO_SKIP_LABEL[mode]) })),
    [t],
  )
  const sizeOptions = useMemo(
    () => SUBTITLE_SIZES.map((size) => ({ value: size, label: t(SUBTITLE_SIZE_LABEL[size]) })),
    [t],
  )
  const afterOptions = useMemo<readonly SelectOption<number>[]>(
    () =>
      STILL_WATCHING_OPTIONS.map((count) => ({
        value: count,
        label: t('media.settings.afterEpisodes', { count }),
      })),
    [t],
  )
  const languageOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: '', label: t('media.settings.noPreference') },
      ...PREFERRED_LANGUAGES.map((code) => ({
        value: code,
        label: languageName(code, language) ?? code,
      })),
    ],
    [t, language],
  )
  useEffect(() => {
    void hydrate()
  }, [hydrate])
  const note = { color: colors.foregroundMuted }
  return (
    <View style={styles.body}>
      {/* save-discard: a personal preference, applies at once (the hub keeps it per person) */}
      <Section
        title={t(
          prefs.source === 'hub' ? 'media.settings.playbackEverywhere' : 'media.settings.playback',
        )}
        testID="media-settings-everywhere"
      >
        <ToggleRow
          label={t('media.settings.autoplayNext')}
          description={t('media.settings.autoplayNextHint')}
          value={values.autoplayNext}
          onValueChange={(autoplayNext) => set({ autoplayNext })}
        />
        <ToggleRow
          label={t('media.settings.stillWatching')}
          description={t('media.settings.stillWatchingHint')}
          value={values.stillWatching}
          onValueChange={(stillWatching) => set({ stillWatching })}
        />
        {values.stillWatching ? (
          <SelectRow
            label={t('media.settings.stillWatchingAfter')}
            options={afterOptions}
            value={values.stillWatchingAfter}
            onChange={(stillWatchingAfter) => set({ stillWatchingAfter })}
          />
        ) : null}
        <SelectRow
          label={t('media.settings.introSkip')}
          options={introOptions}
          value={values.introSkip}
          onChange={(introSkip) => set({ introSkip })}
        />
        <SelectRow
          label={t('media.settings.audioLanguage')}
          options={languageOptions}
          value={values.audioLanguage}
          onChange={(audioLanguage) => set({ audioLanguage })}
        />
        <SelectRow
          label={t('media.settings.subtitleLanguage')}
          options={languageOptions}
          value={values.subtitleLanguage}
          onChange={(subtitleLanguage) => set({ subtitleLanguage })}
          last
        />
      </Section>
      {prefs.source === 'pending' ? (
        <Text style={[styles.note, note]} testID="media-settings-pending">
          {t('media.settings.pending')}
        </Text>
      ) : null}
      {prefs.source === 'failed' ? (
        <View style={styles.failed}>
          <Text style={[styles.note, note]} testID="media-settings-failed">
            {t('media.settings.loadFailed')}
          </Text>
          <View style={styles.retry}>
            <MediaOutlineButton
              icon="rotate-cw"
              label={t('media.common.retry')}
              testID="media-settings-retry"
              onPress={prefs.retry}
            />
          </View>
        </View>
      ) : null}
      {prefs.source === 'hub' ? (
        <Text style={[styles.note, note]}>{t('media.settings.seriesLanguageNote')}</Text>
      ) : null}
      {prefs.source === 'device' ? (
        <Text style={[styles.note, note]} testID="media-settings-device-only">
          {t('media.settings.onDeviceOnly')}
        </Text>
      ) : null}
      <Section
        title={t(computer ? 'media.settings.thisComputer' : 'media.settings.thisPhone')}
        testID="media-settings-this-device"
      >
        <SelectRow
          label={t('media.settings.subtitleSize')}
          options={sizeOptions}
          value={subtitleSize}
          onChange={setSubtitleSize}
          last
        />
      </Section>
      <MediaMyAgeLimit />
      <MediaAdminSection />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: SCREEN_GUTTER },
  body: { gap: SPACING.xl },
  note: { fontSize: TYPOGRAPHY.size.sm, paddingHorizontal: SPACING.md },
  failed: { gap: SPACING.md },
  retry: { flexDirection: 'row', paddingHorizontal: SPACING.md },
})
