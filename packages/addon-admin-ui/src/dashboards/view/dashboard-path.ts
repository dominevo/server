/** The address of a dashboard. The same app is mounted twice, each time under its own base. */
export type DashboardBase = '/dashboard' | '/dashboards'

/**
 * The history state of an editor opened from the view: closing it steps back to that view instead of
 * writing it a second time, or the next step back would seem to do nothing.
 */
export const EDITOR_OVER_VIEW = { overView: true }

export function isOverView(state: unknown): boolean {
  return typeof state === 'object' && state !== null && Reflect.get(state, 'overView') === true
}

export const dashboardPath = (base: DashboardBase, id: string, pageId?: string): string =>
  pageId === undefined ? `${base}/${id}` : `${base}/${id}/${pageId}`
