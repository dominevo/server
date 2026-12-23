/**
 * MediaBrowseRoot — the frame of the media sections: the page under the shell's top bar (which
 * this DECLARES — title, Search, Settings) and the kit's `AppSections` (the viewer's bottom
 * section bar, width-capped on a large window). Home, Series, Movies and Videos are one route; the selector
 * switches the section without growing the stack.
 */
import { MediaCastBar } from './MediaCastBar.js'
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { AppSections, useKitTheme, type KitAppSection } from '@dominevo/viewer-kit'
import { MediaBrowseScreen } from './MediaBrowseScreen.js'
import { MediaHomeScreen } from './MediaHomeScreen.js'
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

/**
 * A route that names a section (a deep link to Series, Movies or Videos) must open on it; one that
 * names none (Home, the default) resumes the section the operator last used. The kit's memory beats
 * `initial`, so a requested section gets a key of its own that remembers nothing yet.
 */
export function browseStateKey(section: MediaSection, requestId: number): string {
  return section === 'home' ? RESUME_KEY : `${RESUME_KEY}-request-${requestId}`
}

const BROWSE_KIND = { series: 'series', movies: 'movie', videos: 'video' } as const

export interface MediaBrowseRootProps {
  readonly route: { readonly params: BrowseParams }
}

/**
 * The active section's page. It declares the shell's top bar itself, so the title follows whichever
 * section the kit shows, including one it restored.
 */
function MediaSectionPage({ id }: { readonly id: MediaSection }): React.JSX.Element {
  const t = useMediaT()
  const nav = useMediaNav()
  const title = t(MEDIA_SECTIONS.find((s) => s.id === id)?.labelKey ?? 'media.nav.home')
  const searchLabel = t('media.search.open')
  const settingsLabel = t('media.settings.title')
  const actions = useMemo(
    () => [
      {
        id: 'media-search',
        icon: 'search',
        label: searchLabel,
        onPress: () => nav.open(MEDIA_SEARCH),
      },
      {
        id: 'media-settings',
        icon: 'settings',
        label: settingsLabel,
        onPress: () => nav.open(MEDIA_SETTINGS),
      },
    ],
    // `nav` is rebuilt on every render; its calls read the live navigation object
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchLabel, settingsLabel],
  )
  useMediaHeader({ form: 'root', title, actions })
  return id === 'home' ? <MediaHomeScreen /> : <MediaBrowseScreen kind={BROWSE_KIND[id]} />
}

export function MediaBrowseRoot({ route }: MediaBrowseRootProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useMediaT()
  const [requestId] = useState(() => ++requestedMounts)
  const sections = useMemo<readonly KitAppSection[]>(
    () =>
      MEDIA_SECTIONS.map((spec) => ({
        id: spec.id,
        label: t(spec.labelKey),
        icon: spec.icon,
        render: () => <MediaSectionPage id={spec.id} />,
      })),
    [t],
  )
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <AppSections
        sections={sections}
        initial={route.params.section}
        stateKey={browseStateKey(route.params.section, requestId)}
        persistent={<MediaCastBar />}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
})
