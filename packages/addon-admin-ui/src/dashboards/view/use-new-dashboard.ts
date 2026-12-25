/** Asks for a name, makes the dashboard with one empty page, and opens it. */
import {
  DASHBOARD_BOUNDS,
  DASHBOARDS_PER_OWNER,
  type DashboardBreakpoint,
  type DashboardContent,
} from '@dominevo/types/client'
import { useAlert, usePrompt } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { callFailureOf } from '../data/call-failure'
import type { DashboardRefused, DashboardsPort } from '../data/port'
import { useCreateDashboard, useDashboardsPort } from '../data/use-dashboards'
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

/** The hub refuses one dashboard too many as an invalid one: whether it is that, the list says. */
async function ownsTheMost(port: DashboardsPort, callerId: string): Promise<boolean> {
  try {
    const own = (await port.list()).filter((one) => one.ownerUserId === callerId)
    return own.length >= DASHBOARDS_PER_OWNER
  } catch {
    // Not known: the hub's own words are shown.
    return false
  }
}

function refusalText(refused: DashboardRefused, full: boolean, t: TFunction): string {
  switch (refused.code) {
    case 'invalid':
      return full
        ? t('dashboards.new.limit', { max: DASHBOARDS_PER_OWNER })
        : t('dashboards.new.invalid', { message: refused.message })
    case 'not-allowed':
      return t('dashboards.new.notAllowed')
    case 'device-not-visible':
      return t('dashboards.new.notVisible')
    case 'device-not-allowed':
      return t('dashboards.new.deviceNotAllowed')
  }
}

function failureText(error: unknown, t: TFunction): string {
  const failure = callFailureOf(error)
  switch (failure.code) {
    case 'not-ready':
      return t('dashboards.notReady')
    case 'not-sent':
      return t('dashboards.new.notSent')
    case 'no-access':
      return t('dashboards.noAccess')
    case 'hub-error':
      return t('dashboards.hubError', { message: failure.message })
    case 'no-answer':
      return t('dashboards.new.noAnswer')
  }
}

export function useNewDashboard(
  callerId: string,
  base: DashboardBase,
  breakpoint: DashboardBreakpoint,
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
      if (answer.status === 'saved') return void navigate(dashboardPath(base, answer.dashboard.id))
      const full = answer.code === 'invalid' && (await ownsTheMost(port, callerId))
      await failed(refusalText(answer, full, t))
    } catch (error) {
      await failed(failureText(error, t))
    }
  }, [ask, tell, t, port, callerId, create, navigate, base, breakpoint])
}
