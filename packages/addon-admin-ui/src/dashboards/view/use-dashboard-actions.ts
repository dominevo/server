/** Copying and deleting a dashboard, asked from the list. */
import { DASHBOARD_BOUNDS } from '@dominevo/types/client'
import { useAlert, useConfirm } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DashboardDeleteAnswer, DashboardSummary } from '../data/port'
import {
  useDashboardsPort,
  useDeleteDashboard,
  useDuplicateDashboard,
} from '../data/use-dashboards'
import { failureText, ownsTheMost, refusalText } from './dashboard-failures'

/** "House (copy)", with the name cut where the whole would be longer than the hub takes. */
function copyTitle(title: string, t: TFunction): string {
  const whole = t('dashboards.duplicate.name', { title })
  const over = whole.length - DASHBOARD_BOUNDS.titleLength
  if (over <= 0) return whole
  return t('dashboards.duplicate.name', { title: `${title.slice(0, -over - 1).trimEnd()}…` })
}

export interface DashboardActions {
  readonly duplicate: (one: DashboardSummary) => Promise<void>
  /** Asks first. */
  readonly remove: (one: DashboardSummary) => Promise<void>
  /** The copies made since the list was opened. */
  readonly copies: ReadonlySet<string>
}

export function useDashboardActions(
  callerId: string,
  onDeleted: (id: string) => void,
): DashboardActions {
  const { t } = useTranslation()
  const tell = useAlert()
  const confirm = useConfirm()
  const port = useDashboardsPort()
  const duplicateOnHub = useDuplicateDashboard(callerId)
  const deleteOnHub = useDeleteDashboard(callerId)
  const [copies, setCopies] = useState<ReadonlySet<string>>(new Set())
  const copying = useRef(false)

  const duplicate = useCallback(
    async (one: DashboardSummary): Promise<void> => {
      // A second press while the hub makes the copy would make another.
      if (copying.current) return
      copying.current = true
      const failed = (message: string): Promise<void> =>
        tell({ title: t('dashboards.duplicate.failed'), message, variant: 'danger' })
      try {
        const answer = await duplicateOnHub({ id: one.id, title: copyTitle(one.title, t) })
        copying.current = false
        if (answer.status === 'saved') {
          setCopies((made) => new Set([...made, answer.dashboard.id]))
        } else if (answer.status === 'not-found') {
          await failed(t('dashboards.notFound.description'))
        } else {
          await failed(refusalText(answer, await ownsTheMost(port, callerId), t))
        }
      } catch (error) {
        copying.current = false
        await failed(failureText(error, t('dashboards.duplicate.notSent'), t))
      }
    },
    [duplicateOnHub, port, callerId, tell, t],
  )

  const remove = useCallback(
    async (one: DashboardSummary): Promise<void> => {
      const own = one.ownerUserId === callerId
      const deleteIt = async (): Promise<void> => {
        const answer = await deleteOnHub(one.id).catch((error: unknown): DashboardDeleteAnswer => {
          throw new Error(failureText(error, t('dashboards.delete.notSent'), t))
        })
        if (answer.status === 'refused') throw new Error(t('dashboards.delete.notAllowed'))
      }
      const deleted = await confirm({
        title: t('dashboards.delete.title', { title: one.title }),
        message: t(own ? 'dashboards.delete.message' : 'dashboards.delete.messageOfOther'),
        confirmLabel: t('dashboards.delete.confirm'),
        cancelLabel: t('dashboards.edit.cancel'),
        variant: 'danger',
        action: deleteIt,
      })
      if (deleted) onDeleted(one.id)
    },
    [deleteOnHub, callerId, confirm, onDeleted, t],
  )

  return { duplicate, remove, copies }
}
