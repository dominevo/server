/**
 * MediaAdminSection — the library's own settings, for administrators only. It is the addon's settings
 * schema (the one the admin UI derives its form from) rendered by the viewer kit's schema form, so
 * there is no hand-written form here and Save / Discard and write-only secrets come with it.
 * Shown only when the hub says the user is an admin (`useKitIsAdmin`, from `auth.me`).
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { Section, SettingsSchemaForm, useKitIsAdmin } from '@dominevo/viewer-kit'
import { MediaAgeLimits } from './components/MediaAgeLimits.js'
import { MediaBlockedItems } from './components/MediaBlockedItems.js'
import { hasAdminKit } from './media-admin-kit.js'
import { SPACING } from './media-tokens.js'
import { useMediaT } from './use-media-t.js'

/** Evaluated once, so the hook below is either always or never called. */
export const HAS_ADMIN_KIT = hasAdminKit({ SettingsSchemaForm, useKitIsAdmin })

export const MEDIA_SETTINGS_ADDON_ID = 'media-library'
export const MEDIA_SETTINGS_CAP = 'media-library'

function AdminGate(): React.JSX.Element | null {
  const t = useMediaT()
  const isAdmin = useKitIsAdmin()
  if (!isAdmin) return null
  return (
    <Section bare title={t('media.settings.administration')}>
      <View style={styles.groups}>
        <SettingsSchemaForm
          addonId={MEDIA_SETTINGS_ADDON_ID}
          cap={MEDIA_SETTINGS_CAP}
          scope="cluster"
        />
        <MediaAgeLimits />
        <MediaBlockedItems />
      </View>
    </Section>
  )
}

export function MediaAdminSection(): React.JSX.Element | null {
  if (!HAS_ADMIN_KIT) return null
  return <AdminGate />
}

const styles = StyleSheet.create({
  groups: { gap: SPACING.xl },
})
