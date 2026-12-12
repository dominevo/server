/**
 * MediaBrowseRoot — the frame of the media sections: the page under the shell's top bar (which
 * this DECLARES — title, Search, Settings) and the kit's `AppSections` (a bottom selector on a
 * phone, a side list from 720 px). Home, Series, Movies and Videos are one route; the selector
 * switches the section without growing the stack.
 */
import React, { useCallback, useMemo, useState } from 'react'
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

const BROWSE_KIND = { series: 'series', movies: 'movie', videos: 'video' } as const

export interface MediaBrowseRootProps {
  readonly route: { readonly params: BrowseParams }
}

export function MediaBrowseRoot({ route }: MediaBrowseRootProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useMediaT()
  const nav = useMediaNav()
  const [section, setSection] = useState<MediaSection>(route.params.section)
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
  const sections = useMemo<readonly KitAppSection[]>(
    () =>
      MEDIA_SECTIONS.map((spec) => ({
        id: spec.id,
        label: t(spec.labelKey),
        icon: spec.icon,
        render: () =>
          spec.id === 'home' ? (
            <MediaHomeScreen />
          ) : (
            <MediaBrowseScreen kind={BROWSE_KIND[spec.id]} />
          ),
      })),
    [t],
  )
  const onChange = useCallback((id: string) => {
    const next = MEDIA_SECTIONS.find((spec) => spec.id === id)
    if (next !== undefined) setSection(next.id)
  }, [])
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <AppSections
        sections={sections}
        initial={route.params.section}
        stateKey="media"
        onChange={onChange}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
})
