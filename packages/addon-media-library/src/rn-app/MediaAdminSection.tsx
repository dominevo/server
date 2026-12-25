/**
 * MediaAdminSection — the administrator's parts of the Media settings. The library's own settings are
 * the addon's settings schema (the one the admin UI derives its form from) rendered by the viewer kit's
 * schema form, so there is no hand-written form here and Save / Discard and write-only secrets come with
 * it. Drawn only when the hub says the user is an admin (`useKitIsAdmin`, from `auth.me`).
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { SettingsSchemaForm, useKitIsAdmin } from '@dominevo/viewer-kit'
import { MediaAgeLimits } from './components/MediaAgeLimits.js'
import { MediaBlockedItems } from './components/MediaBlockedItems.js'
import { hasAdminKit } from './media-admin-kit.js'
import { SPACING } from './media-tokens.js'

/** Evaluated once, so a hook behind it is either always or never called. */
export const HAS_ADMIN_KIT = hasAdminKit({ SettingsSchemaForm, useKitIsAdmin })

export const MEDIA_SETTINGS_ADDON_ID = 'media-library'
export const MEDIA_SETTINGS_CAP = 'media-library'

export interface MediaAdminFormProps {
  /** The sections of the form this tab holds. */
  readonly sectionIds: readonly string[]
}

export function MediaAdminForm({ sectionIds }: MediaAdminFormProps): React.JSX.Element {
  return (
    <SettingsSchemaForm
      addonId={MEDIA_SETTINGS_ADDON_ID}
      cap={MEDIA_SETTINGS_CAP}
      scope="cluster"
      sectionIds={sectionIds}
    />
  )
}

export function MediaPeopleSettings(): React.JSX.Element {
  return (
    <View style={styles.groups}>
      <MediaAgeLimits />
      <MediaBlockedItems />
    </View>
  )
}

const styles = StyleSheet.create({
  groups: { gap: SPACING.xl },
})
