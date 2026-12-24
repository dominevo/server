/** Asks for a name, makes the dashboard with one empty page, and opens it. */
import {
  DASHBOARD_BOUNDS,
  type DashboardBreakpoint,
  type DashboardContent,
} from '@dominevo/types/client'
import { useAlert, usePrompt } from '@dominevo/ui-library'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { isNotReady } from '../data/read-errors'
import { useCreateDashboard } from '../data/use-dashboards'
import { newId } from '../model/new-id'
import { type DashboardBase, dashboardPath } from './dashboard-path'

/** A page has a layout for one size at least: the one it is made on. */
const emptyDashboard = (
  title: string,
  pageTitle: string,
  breakpoint: DashboardBreakpoint,
): DashboardContent => ({
  title,
  pages: [
    { id: newId(), title: pageTitle, sections: [], layouts: { [breakpoint]: { sections: [] } } },
  ],
})

export function useNewDashboard(
  callerId: string,
  base: DashboardBase,
  breakpoint: DashboardBreakpoint,
): () => Promise<void> {
  const { t } = useTranslation()
  const ask = usePrompt()
  const tell = useAlert()
  const navigate = useNavigate()
  const create = useCreateDashboard(callerId)
  return useCallback(async () => {
    const title = await ask({
      title: t('dashboards.new.title'),
      label: t('dashboards.new.name'),
      confirmLabel: t('dashboards.new.create'),
      validate: (value) =>
        value.trim() === '' || value.trim().length > DASHBOARD_BOUNDS.titleLength
          ? t('dashboards.new.nameLength', { max: DASHBOARD_BOUNDS.titleLength })
          : null,
    })
    if (title === null) return
    const failed = (message: string): Promise<void> =>
      tell({ title: t('dashboards.new.failed'), message, variant: 'danger' })
    try {
      const answer = await create(
        emptyDashboard(title.trim(), t('dashboards.new.firstPage'), breakpoint),
      )
      if (answer.status === 'saved') return void navigate(dashboardPath(base, answer.dashboard.id))
      await failed(answer.code === 'invalid' ? answer.message : t('dashboards.new.refused'))
    } catch (error) {
      await failed(t(isNotReady(error) ? 'dashboards.notReady' : 'dashboards.new.noAnswer'))
    }
  }, [ask, tell, t, create, navigate, base, breakpoint])
}
