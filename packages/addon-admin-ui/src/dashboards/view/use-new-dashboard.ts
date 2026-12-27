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
import { useCreateDashboard, useDashboardsPort } from '../data/use-dashboards'
import { newId } from '../model/new-id'
import { failureText, ownsTheMost, refusalText } from './dashboard-failures'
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
  /** The page it is made from opens the first dashboard: going back there would only return. */
  replace = false,
): () => Promise<void> {
  const { t } = useTranslation()
  const ask = usePrompt()
  const tell = useAlert()
  const navigate = useNavigate()
  const port = useDashboardsPort()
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
      if (answer.status === 'saved') {
        return void navigate(dashboardPath(base, answer.dashboard.id), { replace })
      }
      const full = answer.code === 'invalid' && (await ownsTheMost(port, callerId))
      await failed(refusalText(answer, full, t))
    } catch (error) {
      await failed(failureText(error, t('dashboards.new.notSent'), t))
    }
  }, [ask, tell, t, port, callerId, create, navigate, base, breakpoint, replace])
}
