/** What is said of the devices of a room, in the words of the person. */
import { useTranslation } from 'react-i18next'
import type { LampsSummary } from '../../model/lamps'
import type { RoomParts } from './room-parts'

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

/** "21.4°, 1 door or window open": only what is known, and how many do not say. */
export function useRoomText(): (parts: RoomParts, unread: number) => string {
  const { t } = useTranslation()
  return ({ temperature, open, silent }, unread) =>
    [
      temperature,
      open > 0 ? t('dashboards.room.open', { count: open }) : null,
      silent > 0 ? t('dashboards.room.silent', { count: silent }) : null,
      unread > 0 ? t('dashboards.room.unread', { count: unread }) : null,
    ]
      .filter((one) => one !== null)
      .join(', ')
}
