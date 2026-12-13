/**
 * AdminApp — the native Admin app: four sections and Settings, for administrators only.
 *
 * The hub already refuses every call this app makes to a non-admin; the gate here only says so in
 * words instead of four screens of errors.
 */
import React, { useMemo } from 'react'
import { AppSections, EmptyState, useKitIsAdmin, type KitAppSection } from '@dominevo/viewer-kit'
import { ADMIN_SECTIONS, INITIAL_SECTION } from './sections/registry.js'
import { SettingsSection } from './sections/SettingsSection.js'
import { Screen, ScreenBody } from './shared/AdminUi.js'
import { useAdminT } from './shared/use-admin-t.js'
import { BAR_GLYPH } from './shared/glyphs.js'

const STATE_KEY = 'admin'
const SETTINGS = { render: () => <SettingsSection /> }

export function AdminApp(): React.JSX.Element {
  const t = useAdminT()
  const isAdmin = useKitIsAdmin()
  const sections = useMemo<readonly KitAppSection[]>(
    () =>
      ADMIN_SECTIONS.map(({ id, icon, labelKey, Component }) => ({
        id,
        icon,
        label: t(labelKey),
        render: () => <Component />,
      })),
    [t],
  )
  if (!isAdmin) {
    return (
      <Screen title={t('shell.adminOnly.title')}>
        <ScreenBody>
          <EmptyState
            icon={BAR_GLYPH.locked}
            title={t('shell.adminOnly.title')}
            body={t('shell.adminOnly.body')}
          />
        </ScreenBody>
      </Screen>
    )
  }
  return (
    <AppSections
      sections={sections}
      initial={INITIAL_SECTION}
      stateKey={STATE_KEY}
      settings={SETTINGS}
    />
  )
}
