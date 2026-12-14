/**
 * SettingsSection — what the app's Settings entry draws. A placeholder for now: the host draws the
 * Settings chrome (title, Back), so this is only the body.
 */
import React from 'react'
import { EmptyState } from '@dominevo/viewer-kit'
import { ScreenBody } from '../shared/AdminUi.js'
import { BAR_GLYPH } from '../shared/glyphs.js'
import { useAdminT } from '../shared/use-admin-t.js'

export function SettingsSection(): React.JSX.Element {
  const t = useAdminT()
  return (
    <ScreenBody>
      <EmptyState
        icon={BAR_GLYPH.building}
        title={t('shell.comingSoon.title')}
        body={t('shell.comingSoon.body')}
      />
    </ScreenBody>
  )
}
