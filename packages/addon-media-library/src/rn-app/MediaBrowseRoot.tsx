/**
 * MediaBrowseRoot — the frame of the media sections: the page under the shell's top bar (which
 * this DECLARES — title, Search, Settings) and the floating capsule over its foot. Home, Series,
 * Movies and Videos are one route; the capsule switches the section without growing the stack.
 */
import React, { useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { MediaBrowseScreen } from './MediaBrowseScreen.js'
import { MediaHomeScreen } from './MediaHomeScreen.js'
import { MediaCapsule } from './components/MediaCapsule.js'
import { MEDIA_SEARCH, MEDIA_SECTIONS, MEDIA_SETTINGS, type BrowseParams } from './media-routes.js'
import { useMediaHeader, useMediaNav } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

const BROWSE_KIND = { series: 'series', movies: 'movie', videos: 'video' } as const

export interface MediaBrowseRootProps {
  readonly route: { readonly params: BrowseParams }
}

export function MediaBrowseRoot({ route }: MediaBrowseRootProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useMediaT()
  const nav = useMediaNav()
  const { section } = route.params
  const title = t(MEDIA_SECTIONS.find((s) => s.id === section)?.labelKey ?? 'media.nav.home')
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
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <View style={styles.body}>
        {section === 'home' ? (
          <MediaHomeScreen />
        ) : (
          <MediaBrowseScreen kind={BROWSE_KIND[section]} />
        )}
      </View>
      <MediaCapsule active={section} onSelect={nav.showSection} />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  body: { flex: 1 },
})
