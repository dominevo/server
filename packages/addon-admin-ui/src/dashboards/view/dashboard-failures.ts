/** Why the hub did not make, copy or delete a dashboard, in the words of the person. */
import { DASHBOARDS_PER_OWNER } from '@dominevo/types/client'
import type { TFunction } from 'i18next'
import { callFailureOf } from '../data/call-failure'
import type { DashboardRefused, DashboardsPort } from '../data/port'

/** The hub refuses one dashboard too many as an invalid one: whether it is that, the list says. */
export async function ownsTheMost(port: DashboardsPort, callerId: string): Promise<boolean> {
  try {
    const own = (await port.list()).filter((one) => one.ownerUserId === callerId)
    return own.length >= DASHBOARDS_PER_OWNER
  } catch {
    // Not known: the hub's own words are shown.
    return false
  }
}

export function refusalText(refused: DashboardRefused, full: boolean, t: TFunction): string {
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
    case 'admin-only':
      return t('dashboards.new.adminOnly')
  }
}

/** `notSent` says that what was asked did not happen. */
export function failureText(error: unknown, notSent: string, t: TFunction): string {
  const failure = callFailureOf(error)
  switch (failure.code) {
    case 'not-ready':
      return t('dashboards.notReady')
    case 'not-sent':
      return notSent
    case 'no-access':
      return t('dashboards.noAccess')
    case 'hub-error':
      return t('dashboards.hubError', { message: failure.message })
    case 'no-answer':
      return t('dashboards.new.noAnswer')
  }
}
