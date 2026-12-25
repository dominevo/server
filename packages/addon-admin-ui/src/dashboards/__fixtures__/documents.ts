/** A home with a kitchen and a hall, stored for the desktop and the phone. */
import type {
  DashboardContent,
  DashboardPage,
  DashboardSection,
  DashboardWidget,
  GridItem,
  PageLayout,
  SectionPos,
} from '@dominevo/types/client'

export const at = (id: string, x: number, y: number, w: number, h: number): GridItem => ({
  id,
  x,
  y,
  w,
  h,
})

export const pos = (
  id: string,
  x: number,
  y: number,
  w: number,
  ...widgets: GridItem[]
): SectionPos => ({ id, x, y, w, widgets })

export const widget = (
  id: string,
  widgetId: string,
  devices: number[],
  config: DashboardWidget['config'] = {},
): DashboardWidget => ({ id, source: 'core', widgetId, devices, config })

export const OVEN = widget('tileoven', 'device-tile', [1])
export const CAMERA = widget('camkitch', 'camera', [2], { fit: 'cover', muted: true })
export const LAMP = widget('tilelamp', 'device-tile', [3])

const SECTIONS: DashboardSection[] = [
  { id: 'kitchen1', title: 'Kitchen', widgets: [OVEN, CAMERA] },
  { id: 'hallway1', title: 'Hall', widgets: [LAMP] },
]

export const DESKTOP: PageLayout = {
  sections: [
    pos('kitchen1', 0, 0, 6, at('tileoven', 0, 0, 2, 1), at('camkitch', 2, 0, 4, 3)),
    pos('hallway1', 6, 0, 6, at('tilelamp', 0, 0, 2, 1)),
  ],
}

/** The camera has a gap above it, as a resize from the top leaves one. */
export const PHONE: PageLayout = {
  sections: [
    pos('kitchen1', 0, 0, 4, at('tileoven', 0, 0, 4, 1), at('camkitch', 0, 2, 4, 2)),
    pos('hallway1', 0, 4, 4, at('tilelamp', 0, 0, 2, 1)),
  ],
}

export const HOME_PAGE: DashboardPage = {
  id: 'pagehome',
  title: 'Home',
  sections: SECTIONS,
  layouts: { desktop: DESKTOP, phone: PHONE },
}

export const HOME: DashboardContent = { title: 'Our home', pages: [HOME_PAGE] }
