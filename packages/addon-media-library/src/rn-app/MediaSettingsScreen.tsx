/**
 * MediaSettingsScreen — the Media settings. Everybody has two tabs, You and Notifications, and an
 * administrator also Library, Services and People. A viewer that cannot draw the notifications has no
 * such tab, and tabs are drawn only when there is more than one. A tab that was opened stays mounted
 * behind the others: a change not saved in a tab is still there, with its Save / Discard.
 *
 * On a viewer with host API 38 the Library and Services tabs are rows that each open a page, and
 * coming back finds the tab that was left. An older viewer draws the addon's forms in those tabs.
 * Leaving a pushed page with an unsaved order of the sources, or a source's switch or key, asks first.
 * The pages the kit's form draws do not ask: the kit does not say that its form has a draft.
 *
 * "You" holds the signed-in PERSON's playback preferences, which the hub keeps: they follow the
 * person to every device, how the subtitles look included (on its own page). Each applies at once
 * (no Save / Discard).
 *
 * The rows are always there and always work. While the hub's values are not known (not answered
 * yet, or the read failed) they show this device's, one quiet line says so, and a failed read
 * offers a retry. A hub that has no per-person preferences yet says so, and the values stay on
 * this device. Only when the hub keeps them does the title say "on all your devices".
 */
import React, { useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useMediaPrefsStore } from './media-prefs-store.js'
import {
  INTRO_SKIP_MODES,
  STILL_WATCHING_OPTIONS,
  type IntroSkipMode,
} from './media-next-episode.js'
import { languageName, PREFERRED_LANGUAGES } from './media-tracks.js'
import * as ViewerKit from '@dominevo/viewer-kit'
import {
  Section,
  SelectRow,
  ToggleRow,
  useKitIsAdmin,
  useKitLanguage,
  useKitTheme,
  type SelectOption,
  KitScreenScroll,
  SegmentedTabs,
} from '@dominevo/viewer-kit'
import { HAS_ADMIN_KIT, MediaAdminForm, MediaPeopleSettings } from './MediaAdminSection.js'
import { MediaBinSettingsRow } from './components/MediaBinSettingsRow.js'
import { MediaMyAgeLimit } from './components/MediaMyAgeLimit.js'
import { MediaNotifications } from './components/MediaNotifications.js'
import { MediaLibraryRows, MediaServiceRows } from './components/MediaSettingsRows.js'
import { MediaOutlineButton } from './components/MediaOutlineButton.js'
import { PRESET_LABEL } from './components/MediaSubtitlePresets.js'
import { MediaValueRow } from './components/MediaValueRow.js'
import {
  LIBRARY_SECTIONS,
  MEDIA_SETTINGS_TABS,
  SERVICES_SECTIONS,
  type MediaSettingsTab,
} from './media-settings-tabs.js'
import { hasNotifyKit } from './media-notify-kit.js'
import { MEDIA_SUBTITLE_LOOK, type SettingsParams } from './media-routes.js'
import { useMediaHeader, useMediaNav } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'
import { usePlaybackPrefs } from './use-playback-prefs.js'

const INTRO_SKIP_LABEL: Record<IntroSkipMode, string> = {
  off: 'media.settings.introSkipOff',
  button: 'media.settings.introSkipButton',
  auto: 'media.settings.introSkipAuto',
}
const PAGE_MAX_WIDTH = 760
const TABS_MAX_WIDTH = 520

/** A viewer with the settings pages' pieces (host API 38); an older one draws the forms in the tabs. */
function hasSettingsPages(): boolean {
  return HAS_ADMIN_KIT && typeof ViewerKit.ReorderList === 'function'
}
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
  if (!alone && HAS_ADMIN_KIT && ViewerKit.SettingsFrame !== undefined) return <FramedSettings />
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <KitScreenScroll contentContainerStyle={styles.content}>
        {alone ? <MediaAdminForm sectionIds={[section]} /> : <MediaSettingsBody />}
      </KitScreenScroll>
    </View>
  )
}

/** The tabs in the kit's own frame (host API 39): a fixed header, and a fixed Save / Discard. */
function FramedSettings(): React.JSX.Element | null {
  const { colors } = useKitTheme()
  const tabs = useMediaSettingsTabs()
  const Frame = ViewerKit.SettingsFrame
  if (Frame === undefined) return null
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <Frame tabs={tabs} testID="media-settings-tabs" />
    </View>
  )
}

/** The settings without a page of their own: the kit's Settings page draws the bar and the scroller. */
export function MediaSettingsBody(): React.JSX.Element {
  // Evaluated once per app, so the hook inside is either always or never called.
  return HAS_ADMIN_KIT ? <GatedSettings /> : <YourSettings />
}

/** One tab of the Media settings. */
export interface MediaSettingsTabEntry {
  readonly id: MediaSettingsTab
  /** Already translated. */
  readonly label: string
  readonly render: () => React.JSX.Element
}

/**
 * The tabs of the Media settings, declared once: those this person is offered.
 * Needs a viewer with the administration pieces (`HAS_ADMIN_KIT`).
 */
export function useMediaSettingsTabs(): readonly MediaSettingsTabEntry[] {
  const t = useMediaT()
  const isAdmin = useKitIsAdmin()
  return MEDIA_SETTINGS_TABS.filter(
    ({ id, adminOnly }) => (isAdmin || !adminOnly) && (HAS_NOTIFY_KIT || id !== 'notify'),
  ).map(({ id, labelKey }) => ({ id, label: t(labelKey), render: () => <TabBody id={id} /> }))
}

/** A plain tab row over the selected tab. */
function GatedSettings(): React.JSX.Element {
  const tabs = useMediaSettingsTabs()
  const [tab, setTab] = useState<MediaSettingsTab>('you')
  const [opened, setOpened] = useState<readonly MediaSettingsTab[]>(['you'])
  const active = tabs.some((held) => held.id === tab) ? tab : 'you'
  const open = (next: MediaSettingsTab): void => {
    setTab(next)
    setOpened((current) => (current.includes(next) ? current : [...current, next]))
  }
  return (
    <View style={styles.tabbed}>
      {tabs.length > 1 ? (
        <View style={styles.tabs}>
          <SegmentedTabs<MediaSettingsTab>
            options={tabs.map(({ id, label }) => ({ id, label }))}
            value={active}
            onChange={open}
            testID="media-settings-tabs"
          />
        </View>
      ) : null}
      {tabs
        .filter(({ id }) => opened.includes(id))
        .map(({ id, render }) => (
          <View key={id} style={id === active ? null : styles.behind}>
            {render()}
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
    if (hasSettingsPages()) return <MediaLibraryRows />
    return (
      <View style={styles.body}>
        <MediaAdminForm sectionIds={LIBRARY_SECTIONS} />
        <MediaBinSettingsRow />
      </View>
    )
  }
  if (id === 'services') {
    if (hasSettingsPages()) return <MediaServiceRows />
    return <MediaAdminForm sectionIds={SERVICES_SECTIONS} />
  }
  if (id === 'people') return <MediaPeopleSettings />
  return <YourSettings />
}

function YourSettings(): React.JSX.Element {
  const t = useMediaT()
  const language = useKitLanguage().resolved
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const prefs = usePlaybackPrefs()
  const { values, set } = prefs
  const hydrate = useMediaPrefsStore((s) => s.hydrate)
  const introOptions = useMemo(
    () => INTRO_SKIP_MODES.map((mode) => ({ value: mode, label: t(INTRO_SKIP_LABEL[mode]) })),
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
        />
        <MediaValueRow
          testID="media-settings-subtitle-look"
          label={t('media.subtitles.lookTitle')}
          line={null}
          value={t(PRESET_LABEL[values.subtitleLook.preset])}
          onPress={() => nav.open(MEDIA_SUBTITLE_LOOK)}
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
