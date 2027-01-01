/**
 * MediaBrowseRoot — the frame of the media sections: the page under the shell's top bar (which
 * this DECLARES — title, Search, and Settings where the selector has no entry for it) and the
 * section selector: the kit's `AppSections` (the viewer's bottom section bar), or on a computer the
 * side column of `media-frame`. Home, Series, Movies, Videos and Catalogue are one route; the
 * selector switches the section without growing the stack.
 */
import { MediaCastBar } from './MediaCastBar.js'
import React, { useEffect, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useIsFocused } from '@react-navigation/native'
import {
  AppSections,
  useAppSectionsSettingsAction,
  useKitTheme,
  type KitAppSection,
  type KitAppSettings,
} from '@dominevo/viewer-kit'
import { MediaBrowseScreen } from './MediaBrowseScreen.js'
import { MediaCatalogueScreen } from './MediaCatalogueScreen.js'
import { MediaHomeScreen } from './MediaHomeScreen.js'
import { useMediaFrame } from './media-frame.js'
import { offeredSection, offeredSections } from './media-offered.js'
import { HAS_ADMIN_KIT } from './MediaAdminSection.js'
import { MediaSettingsBody, useMediaSettingsTabs } from './MediaSettingsScreen.js'
import {
  MEDIA_SEARCH,
  MEDIA_SECTIONS,
  MEDIA_SETTINGS,
  type BrowseParams,
  type MediaSection,
} from './media-routes.js'
import { useMediaHeader, useMediaNav } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

/** The kit remembers the active section per `stateKey` and lets it win over `initial`. */
const RESUME_KEY = 'media'
let requestedMounts = 0

function requestKey(requestId: number): string {
  return `${RESUME_KEY}-request-${requestId}`
}

/**
 * A route that names a section (a deep link to Series, Movies or Videos) must open on it; one that
 * names none (Home, the default) resumes the section the operator last used. The kit's memory beats
 * `initial`, so a requested section gets a key of its own that remembers nothing yet.
 */
export function browseStateKey(section: MediaSection, requestId: number): string {
  return section === 'home' ? RESUME_KEY : requestKey(requestId)
}

/** The app's settings as the kit's own page, which the kit puts in its bar or behind an action. */
const KIT_SETTINGS: KitAppSettings = { render: () => <MediaSettingsBody /> }

/** With its tabs, which a viewer with host API 39 draws in its own frame; an older one draws `render`. */
function useTabbedSettings(): KitAppSettings {
  const tabs = useMediaSettingsTabs()
  return { ...KIT_SETTINGS, tabs }
}
// Evaluated once per app, so the hook inside is either always or never called.
const useKitSettings = HAS_ADMIN_KIT ? useTabbedSettings : (): KitAppSettings => KIT_SETTINGS
/** A kit that takes no more sections than this would add an entry beside the page's own button. */
const SECTIONS_BESIDE_SETTINGS = 4

/** Whether the settings are handed to the kit; on an older viewer the page's own button opens them. */
function settingsInKit(): boolean {
  return offeredSections().length > SECTIONS_BESIDE_SETTINGS
}

export interface MediaBrowseRootProps {
  readonly route: { readonly params: BrowseParams }
}

/**
 * The active section's page. It declares the shell's top bar itself, so the title follows whichever
 * section the kit shows, including one it restored.
 */
interface MediaSectionPageProps {
  readonly id: MediaSection
  /** Kept behind another section: it holds its place and leaves the bar alone. */
  readonly hidden?: boolean
}

function MediaSectionPage({ id, hidden = false }: MediaSectionPageProps): React.JSX.Element {
  const t = useMediaT()
  const nav = useMediaNav()
  const { framed, noteSection } = useMediaFrame()
  const title = t(MEDIA_SECTIONS.find((s) => s.id === id)?.labelKey ?? 'media.nav.home')
  const searchLabel = t('media.search.open')
  const settingsLabel = t('media.settings.title')
  // the kit's own answer for the settings handed to it: an action, or `null` where they are in its bar
  const kitSettings = useAppSectionsSettingsAction()
  const kitHasSettings = settingsInKit()
  const actions = useMemo(
    () => [
      {
        id: 'media-search',
        icon: 'search',
        label: searchLabel,
        onPress: () => nav.open(MEDIA_SEARCH),
      },
      // on a computer the settings are at the foot of the side column
      ...(framed || kitHasSettings
        ? []
        : [
            {
              id: 'media-settings',
              icon: 'settings',
              label: settingsLabel,
              onPress: () => nav.open(MEDIA_SETTINGS),
            },
          ]),
      ...(framed || kitSettings === null ? [] : [kitSettings]),
    ],
    // `nav` is rebuilt on every render; its calls read the live navigation object
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchLabel, settingsLabel, framed, kitSettings, kitHasSettings],
  )
  useMediaHeader(hidden ? null : { form: 'root', title, actions })
  // the kit's bar restores and switches sections by itself: the page it shows says which one it is
  useEffect(() => {
    if (!hidden) noteSection(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, hidden])
  if (id === 'home') return <MediaHomeScreen />
  if (id === 'catalogue') return <MediaCatalogueScreen />
  return <MediaBrowseScreen section={id} />
}

/** The sections of a computer: every one that was opened stays as it was left, one is on screen. */
function ColumnSections(): React.JSX.Element {
  const section = offeredSection(useMediaFrame().section)
  const [opened, setOpened] = useState<readonly MediaSection[]>([section])
  const mounted = opened.includes(section) ? opened : [...opened, section]
  useEffect(() => setOpened(mounted), [section])
  return (
    <>
      {mounted.map((id) => (
        <View key={id} style={[styles.page, id === section ? null : styles.hidden]}>
          <MediaSectionPage id={id} hidden={id !== section} />
        </View>
      ))}
      <MediaCastBar />
    </>
  )
}

interface BarSectionsProps {
  readonly initial: MediaSection
  /** Open on `initial` even where the kit remembers another section. */
  readonly forced: boolean
}

/** The sections everywhere else: the kit's own section bar. */
function BarSections({ initial, forced }: BarSectionsProps): React.JSX.Element {
  const t = useMediaT()
  const [stateKey] = useState(() => {
    requestedMounts += 1
    return forced ? requestKey(requestedMounts) : browseStateKey(initial, requestedMounts)
  })
  const settings = useKitSettings()
  const sections = useMemo<readonly KitAppSection[]>(
    () =>
      offeredSections().map((spec) => ({
        id: spec.id,
        label: t(spec.labelKey),
        icon: spec.icon,
        render: () => <MediaSectionPage id={spec.id} />,
      })),
    [t],
  )
  return (
    <AppSections
      sections={sections}
      initial={offeredSection(initial)}
      stateKey={stateKey}
      {...(settingsInKit() ? { settings } : {})}
      persistent={<MediaCastBar />}
    />
  )
}

export function MediaBrowseRoot({ route }: MediaBrowseRootProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const { framed, section, noteRoot } = useMediaFrame()
  const onTop = useIsFocused()
  useEffect(() => {
    if (onTop) noteRoot()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onTop])
  // A window made narrow keeps the section the column was on.
  const [wasFramed, setWasFramed] = useState(framed)
  useEffect(() => {
    if (framed) setWasFramed(true)
  }, [framed])
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      {framed ? (
        <ColumnSections />
      ) : (
        <BarSections initial={wasFramed ? section : route.params.section} forced={wasFramed} />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  hidden: { display: 'none' },
})
