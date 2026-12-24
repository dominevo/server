/** The address of a dashboard. The same app is mounted twice, each time under its own base. */
export type DashboardBase = '/dashboard' | '/dashboards'

export const dashboardPath = (base: DashboardBase, id: string, pageId?: string): string =>
  pageId === undefined ? `${base}/${id}` : `${base}/${id}/${pageId}`
