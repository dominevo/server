/**
 * The port the app runs on. This hub has no dashboards yet: every call answers "not ready", so the
 * page says so instead of showing an empty list. The hub client takes its place (planning#765).
 */
import type { DashboardsPort } from './port'
import { DASHBOARDS_NOT_READY } from './read-errors'

class NotReadyError extends Error {
  readonly data = { i18n: { code: DASHBOARDS_NOT_READY } }

  constructor() {
    super('The dashboards are not ready')
  }
}

const notReady = (): Promise<never> => Promise.reject(new NotReadyError())

export const appPort: DashboardsPort = {
  list: notReady,
  get: notReady,
  create: notReady,
  update: notReady,
  duplicate: notReady,
  delete: notReady,
  share: notReady,
  unshare: notReady,
  listGrants: notReady,
}
