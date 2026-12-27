/** Why the hub cannot tell whether a condition holds, in a few words. */
import type { AutomationWhen } from '@dominevo/types'
import { conditionDevices, widgetConditionProblem } from '@dominevo/types/client'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../data/page-tiles'

export function useWhyUnknown(): (when: AutomationWhen) => string {
  const { t } = useTranslation()
  const { tileOf } = usePageTilesContext()
  return useCallback(
    (when) => {
      const devices = widgetConditionProblem(when) === null ? [...conditionDevices(when)] : []
      const reads = devices.map(tileOf)
      if (reads.some(({ status }) => status === 'gone')) return t('dashboards.edit.unknown.gone')
      const silent = reads.flatMap((read) =>
        read.status === 'ok' && (read.tile.state === 'unknown' || read.tile.state === 'offline')
          ? [`${read.tile.name} · ${read.tile.stateText.text}`]
          : [],
      )
      return silent[0] ?? t('dashboards.edit.unknown.unread')
    },
    [t, tileOf],
  )
}
