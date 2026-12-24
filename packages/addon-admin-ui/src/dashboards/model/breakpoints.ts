import type { DashboardBreakpoint } from '@dominevo/types/client'

const TABLET_FROM_PX = 700
const DESKTOP_FROM_PX = 1200

/** `width` is the width of the page, not of the window. */
export function breakpointOf(width: number): DashboardBreakpoint {
  if (width >= DESKTOP_FROM_PX) return 'desktop'
  return width >= TABLET_FROM_PX ? 'tablet' : 'phone'
}
