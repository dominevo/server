/**
 * MediaSettingsPageScreen — one page of the library's settings: its sections of the addon's form,
 * drawn and saved by the kit. For administrators; anybody else is told there is nothing here.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { EmptyState, KitScreenScroll, useKitIsAdmin, useKitTheme } from '@dominevo/viewer-kit'
import { MediaAdminForm } from './MediaAdminSection.js'
import { SETTINGS_PAGES, type SettingsPageId } from './media-settings-model.js'
import { SCREEN_GUTTER } from './media-tokens.js'
import { useMediaHeader } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

export interface MediaSettingsPageProps {
  readonly title: string
  readonly children: React.ReactNode
}

/** The shell's title, the scroller and the width of a settings page; for administrators. */
export function MediaSettingsPage({ title, children }: MediaSettingsPageProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  // always called: a host that draws the settings pages has it
  const isAdmin = useKitIsAdmin()
  useMediaHeader({ form: 'inner', title })
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <KitScreenScroll contentContainerStyle={styles.content}>
        {isAdmin ? (
          <View style={styles.body}>{children}</View>
        ) : (
          <EmptyState icon="lock" title={t('media.settings.adminOnly')} />
        )}
      </KitScreenScroll>
    </View>
  )
}

export function MediaSettingsPageScreen({
  page,
}: {
  readonly page: SettingsPageId
}): React.JSX.Element {
  const t = useMediaT()
  const { titleKey, sectionIds } = SETTINGS_PAGES[page]
  return (
    <MediaSettingsPage title={t(titleKey)}>
      <MediaAdminForm sectionIds={sectionIds} />
    </MediaSettingsPage>
  )
}

const PAGE_MAX_WIDTH = 760

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: SCREEN_GUTTER },
  body: { maxWidth: PAGE_MAX_WIDTH },
})
