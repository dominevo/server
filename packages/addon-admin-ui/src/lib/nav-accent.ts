/**
 * The ONE place that decides which accent and header icon a sidebar section
 * wears. The colours are theme tokens (`--color-section-*`); see
 * `SIDEBAR_ACCENT_CLASSES` in the ui-library.
 */
import { type SidebarAccent } from '@dominevo/ui-library'
import { type LucideIcon, Cable, Camera, Puzzle, ScanEye, Server } from 'lucide-react'
import { type NavSectionKey } from './nav-data'

export interface SectionLook {
  readonly accent: SidebarAccent
  readonly icon: LucideIcon
}

/** Addon-created custom sections and the legacy "Addon Pages" group. */
export const ADDON_SECTION_LOOK: SectionLook = { accent: 'addons', icon: Puzzle }

/** One accent for the whole sidebar; only the header icon tells sections apart. */
export const SECTION_LOOK: Readonly<Record<NavSectionKey, SectionLook>> = {
  top: { accent: 'devices', icon: Camera },
  cameras: { accent: 'devices', icon: ScanEye },
  connections: { accent: 'devices', icon: Cable },
  system: { accent: 'devices', icon: Server },
}

/** The look of a section by key: a built-in one, else the addon look. */
export function sectionLook(key: string): SectionLook {
  switch (key) {
    case 'top':
    case 'cameras':
    case 'connections':
    case 'system':
      return SECTION_LOOK[key]
    default:
      return ADDON_SECTION_LOOK
  }
}
