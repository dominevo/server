/**
 * MediaSettingsScreen — the media surface's own settings. Only what works: the
 * next-episode autoplay of the player, "Still watching?" and the languages. A preference lives on this device and
 * applies at once (a display preference, not a hub setting, so there is no
 * Save / Discard).
 */
import React, { useEffect, useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { SCREEN_GUTTER, SPACING } from './media-tokens.js'
import { useMediaPrefsStore } from './media-prefs-store.js'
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
import { useIntroSkip } from './use-intro-skip.js'
import { useMediaHeader } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

const INTRO_SKIP_LABEL: Record<IntroSkipMode, string> = {
  off: 'media.settings.introSkipOff',
  button: 'media.settings.introSkipButton',
  auto: 'media.settings.introSkipAuto',
}

export function MediaSettingsScreen(): React.JSX.Element {
  const t = useMediaT()
  const language = useKitLanguage().resolved
  const { colors } = useKitTheme()
  const autoplayNext = useMediaPrefsStore((s) => s.autoplayNext)
  const intro = useIntroSkip()
  const introOptions = useMemo(
    () => INTRO_SKIP_MODES.map((mode) => ({ value: mode, label: t(INTRO_SKIP_LABEL[mode]) })),
    [t],
  )
  const setAutoplayNext = useMediaPrefsStore((s) => s.setAutoplayNext)
  const audioLanguage = useMediaPrefsStore((s) => s.audioLanguage)
  const subtitleLanguage = useMediaPrefsStore((s) => s.subtitleLanguage)
  const setAudioLanguage = useMediaPrefsStore((s) => s.setAudioLanguage)
  const setSubtitleLanguage = useMediaPrefsStore((s) => s.setSubtitleLanguage)
  const stillWatching = useMediaPrefsStore((s) => s.stillWatching)
  const stillWatchingAfter = useMediaPrefsStore((s) => s.stillWatchingAfter)
  const setStillWatching = useMediaPrefsStore((s) => s.setStillWatching)
  const setStillWatchingAfter = useMediaPrefsStore((s) => s.setStillWatchingAfter)
  const hydrate = useMediaPrefsStore((s) => s.hydrate)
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
  useMediaHeader({ form: 'inner', title: t('media.settings.title') })
  useEffect(() => {
    void hydrate()
  }, [hydrate])
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <KitScreenScroll contentContainerStyle={styles.content}>
        {/* save-discard: a device display preference, applies at once and is not a hub setting */}
        <Section title={t('media.settings.playback')}>
          <ToggleRow
            label={t('media.settings.autoplayNext')}
            description={t('media.settings.autoplayNextHint')}
            value={autoplayNext}
            onValueChange={setAutoplayNext}
          />
          <ToggleRow
            label={t('media.settings.stillWatching')}
            description={t('media.settings.stillWatchingHint')}
            value={stillWatching}
            onValueChange={setStillWatching}
          />
          {/* the choice is the signed-in person's: no row until the hub said who that is */}
          {intro.known ? (
            <SelectRow
              label={t('media.settings.introSkip')}
              options={introOptions}
              value={intro.mode}
              onChange={intro.set}
            />
          ) : null}
          {stillWatching ? (
            <SelectRow
              label={t('media.settings.stillWatchingAfter')}
              options={afterOptions}
              value={stillWatchingAfter}
              onChange={setStillWatchingAfter}
            />
          ) : null}
          <SelectRow
            label={t('media.settings.audioLanguage')}
            options={languageOptions}
            value={audioLanguage}
            onChange={setAudioLanguage}
          />
          <SelectRow
            label={t('media.settings.subtitleLanguage')}
            options={languageOptions}
            value={subtitleLanguage}
            onChange={setSubtitleLanguage}
            last
          />
        </Section>
        <MediaAdminSection />
      </KitScreenScroll>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
})
