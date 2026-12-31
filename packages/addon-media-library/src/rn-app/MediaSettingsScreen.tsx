/**
 * MediaSettingsScreen — the Media settings. Everybody has two tabs, You and Notifications, and an
 * administrator also Library, Services and People. A viewer that cannot draw the notifications has no
 * such tab, and tabs are drawn only when there is more than one. A tab that was opened stays mounted
 * behind the others: a change that was not saved is still there, with its Save / Discard.
 *
 * "You" is two groups that say where each one applies. The playback preferences are the signed-in PERSON's and the hub keeps them: they follow
 * the person to every device. The subtitle size stays on this device, because a large screen and
 * a small one want different sizes. Each applies at once (no Save / Discard).
 *
 * The rows are always there and always work. While the hub's values are not known (not answered
 * yet, or the read failed) they show this device's, one quiet line says so, and a failed read
 * offers a retry. A hub that has no per-person preferences yet says so, and the values stay on
 * this device. Only when the hub keeps them does the title say "on all your devices".
 */
import React, { useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { SUBTITLE_SIZES, useMediaPrefsStore, type SubtitleSize } from './media-prefs-store.js'
import {
  INTRO_SKIP_MODES,
  STILL_WATCHING_OPTIONS,
  type IntroSkipMode,
} from './media-next-episode.js'
import { languageName, PREFERRED_LANGUAGES } from './media-tracks.js'
import * as ViewerKit from '@dominevo/viewer-kit'
import {
  SegmentedTabs,
  Section,
  SelectRow,
  ToggleRow,
  useKitIsAdmin,
  useKitLanguage,
  useKitTheme,
  type SelectOption,
  KitScreenScroll,
} from '@dominevo/viewer-kit'
import { HAS_ADMIN_KIT, MediaAdminForm, MediaPeopleSettings } from './MediaAdminSection.js'
import { MediaBinSettingsRow } from './components/MediaBinSettingsRow.js'
import { MediaMyAgeLimit } from './components/MediaMyAgeLimit.js'
import { MediaNotifications } from './components/MediaNotifications.js'
import { MediaOutlineButton } from './components/MediaOutlineButton.js'
import {
  LIBRARY_SECTIONS,
  MEDIA_SETTINGS_TABS,
  SERVICES_SECTIONS,
  type MediaSettingsTab,
} from './media-settings-tabs.js'
import { hasNotifyKit } from './media-notify-kit.js'
import { useMediaDevice } from './use-media-device.js'
import type { SettingsParams } from './media-routes.js'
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

const PAGE_MAX_WIDTH = 760
const TABS_MAX_WIDTH = 520

/** Read once: a viewer has the notifications or it does not. */
const HAS_NOTIFY_KIT = hasNotifyKit(ViewerKit)

export function MediaSettingsScreen({ section }: SettingsParams): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const alone = section !== undefined && HAS_ADMIN_KIT
  useMediaHeader({
    form: 'inner',
    title: t(alone ? 'media.player.onlineTitle' : 'media.settings.title'),
  })
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <KitScreenScroll contentContainerStyle={styles.content}>
        {alone ? <MediaAdminForm sectionIds={[section]} /> : <MediaSettingsBody />}
      </KitScreenScroll>
    </View>
  )
}

/** The settings without a page of their own: the kit's Settings page draws the bar and the scroller. */
export function MediaSettingsBody(): React.JSX.Element {
  // Evaluated once per app, so the hook inside is either always or never called.
  return HAS_ADMIN_KIT ? <GatedSettings /> : <YourSettings />
}

function GatedSettings(): React.JSX.Element {
  const t = useMediaT()
  const isAdmin = useKitIsAdmin()
  const [tab, setTab] = useState<MediaSettingsTab>('you')
  const [opened, setOpened] = useState<readonly MediaSettingsTab[]>(['you'])
  const offered = MEDIA_SETTINGS_TABS.filter(
    ({ id, adminOnly }) => (isAdmin || !adminOnly) && (HAS_NOTIFY_KIT || id !== 'notify'),
  )
  const isOffered = (id: MediaSettingsTab): boolean => offered.some((held) => held.id === id)
  const active = isOffered(tab) ? tab : 'you'
  const open = (next: MediaSettingsTab): void => {
    setTab(next)
    setOpened((current) => (current.includes(next) ? current : [...current, next]))
  }
  return (
    <View style={styles.tabbed}>
      {offered.length > 1 ? (
        <View style={styles.tabs}>
          <SegmentedTabs<MediaSettingsTab>
            options={offered.map(({ id, labelKey }) => ({ id, label: t(labelKey) }))}
            value={active}
            onChange={open}
            testID="media-settings-tabs"
          />
        </View>
      ) : null}
      {opened.filter(isOffered).map((id) => (
        <View key={id} style={id === active ? null : styles.behind}>
          <TabBody id={id} />
        </View>
      ))}
    </View>
  )
}

interface TabBodyProps {
  readonly id: MediaSettingsTab
}

function TabBody({ id }: TabBodyProps): React.JSX.Element {
  if (id === 'notify') return <MediaNotifications />
  if (id === 'library') {
    return (
      <View style={styles.body}>
        <MediaAdminForm sectionIds={LIBRARY_SECTIONS} />
        <MediaBinSettingsRow />
      </View>
    )
  }
  if (id === 'services') return <MediaAdminForm sectionIds={SERVICES_SECTIONS} />
  if (id === 'people') return <MediaPeopleSettings />
  return <YourSettings />
}

function YourSettings(): React.JSX.Element {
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
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: SCREEN_GUTTER },
  // A row on a wide window keeps its value near its label.
  tabbed: { gap: SPACING.xl, maxWidth: PAGE_MAX_WIDTH },
  tabs: { maxWidth: TABS_MAX_WIDTH },
  behind: { display: 'none' },
  body: { gap: SPACING.xl, maxWidth: PAGE_MAX_WIDTH },
  note: { fontSize: TYPOGRAPHY.size.sm, paddingHorizontal: SPACING.md },
  failed: { gap: SPACING.md },
  retry: { flexDirection: 'row', paddingHorizontal: SPACING.md },
})
