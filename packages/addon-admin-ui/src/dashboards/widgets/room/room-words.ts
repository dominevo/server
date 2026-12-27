/** What is said of the devices of a room, in the words of the person. */
import { useTranslation } from 'react-i18next'
import type { LampsSummary } from './lamps'

/** "3 of 5 on, 1 does not answer": what nobody knows is said, and is not among those that are off. */
export function useLampsText(): (summary: LampsSummary, unread: number) => string {
  const { t } = useTranslation()
  return ({ total, on, silent }, unread) => {
    const known =
      total === 0
        ? t('dashboards.room.noLights')
        : silent === total
          ? null
          : t('dashboards.room.lightsOn', { count: on, total })
    return [
      known,
      silent > 0 ? t('dashboards.room.silent', { count: silent }) : null,
      unread > 0 ? t('dashboards.room.unread', { count: unread }) : null,
    ]
      .filter((one) => one !== null)
      .join(', ')
  }
}
