/** IntegrationsSection — placeholder until the section is built (planning#1178); its owner replaces this body. */
import React from 'react'
import { ComingSoon } from '../shared/AdminUi.js'
import { useAdminT } from '../shared/use-admin-t.js'

export function IntegrationsSection(): React.JSX.Element {
  const t = useAdminT()
  return <ComingSoon title={t('shell.sections.integrations')} />
}
