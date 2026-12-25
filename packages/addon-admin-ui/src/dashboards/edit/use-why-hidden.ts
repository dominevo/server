/** Why a widget is hidden now, in a few words. */
import { type AutomationWhen, forEachLeaf } from '@dominevo/types'
import {
  conditionDevices,
  type DashboardBreakpoint,
  type DashboardWidget,
  widgetConditionProblem,
} from '@dominevo/types/client'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { type PageTiles, usePageTilesContext } from '../data/page-tiles'
import { type People, usePeople } from '../data/use-people'
import type { HiddenBecause } from '../model/visibility'

/** More would not fit on a small widget. */
const MOST_NAMES = 2

/** The one device a condition compares; none when it reads others, or something else than a value. */
function comparedDevice(when: AutomationWhen): number | undefined {
  if (widgetConditionProblem(when) !== null) return undefined
  const [only, ...others] = conditionDevices(when)
  let compares = true
  forEachLeaf(when, ({ kind }) => {
    compares &&= kind === 'device-is' || kind === 'time-is'
  })
  return compares && others.length === 0 ? only : undefined
}

function stateNow(when: AutomationWhen | undefined, tiles: PageTiles): string | null {
  const device = when && comparedDevice(when)
  const read = device === undefined ? undefined : tiles.tileOf(device)
  if (read?.status !== 'ok') return null
  const { name, state, stateText } = read.tile
  return state === 'unknown' || state === 'offline' ? null : `${name} · ${stateText.text}`
}

function namesOf({ people }: People, userIds: readonly string[]): string {
  const names = userIds.flatMap((id) => people.find((one) => one.id === id)?.name ?? [])
  const more = names.length - MOST_NAMES
  return names.slice(0, MOST_NAMES).join(', ') + (more > 0 ? ` +${more}` : '')
}

export type WhyHidden = (widget: DashboardWidget, because: HiddenBecause) => string

export interface WhyHiddenOptions {
  readonly callerId: string
  readonly dashboardId: string
  readonly isAdmin: boolean
  /** Some rule names people. */
  readonly namesPeople: boolean
  readonly screen: DashboardBreakpoint
}

export function useWhyHidden(options: WhyHiddenOptions): WhyHidden {
  const { callerId, dashboardId, isAdmin, namesPeople, screen } = options
  const { t } = useTranslation()
  const tiles = usePageTilesContext()
  const people = usePeople({ callerId, dashboardId, isAdmin, enabled: namesPeople })
  return useCallback(
    ({ visible }, because) => {
      switch (because) {
        case 'screen':
          return t(`dashboards.edit.hidden.on.${screen}`)
        case 'people': {
          if (visible?.people?.mode === 'except') return t('dashboards.edit.hidden.notForYou')
          const names = namesOf(people, visible?.people?.userIds ?? [])
          return names === ''
            ? t('dashboards.edit.hidden.forOthers')
            : t('dashboards.edit.hidden.onlyFor', { names })
        }
        case 'empty':
          return t('dashboards.edit.hidden.empty')
        case 'condition':
          return stateNow(visible?.when, tiles) ?? t('dashboards.edit.hidden.condition')
      }
    },
    [t, screen, people, tiles],
  )
}
