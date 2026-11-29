/**
 * The ONE place that decides which accent and header icon a sidebar section
 * wears. The colours are theme tokens (`--color-section-*`); see
 * `SIDEBAR_ACCENT_CLASSES` in the ui-library.
 */
import { type SidebarAccent } from '@dominevo/ui-library'
import { type LucideIcon, ScanEye, Server, ShieldCheck, Puzzle, Camera } from 'lucide-react'
import { type NavSectionKey } from './nav-data'

export interface SectionLook {
  readonly accent: SidebarAccent
  readonly icon: LucideIcon
}

/** Addon-created custom sections and the legacy "Addon Pages" group. */
export const ADDON_SECTION_LOOK: SectionLook = { accent: 'addons', icon: Puzzle }

export const SECTION_LOOK: Readonly<Record<NavSectionKey, SectionLook>> = {
  top: { accent: 'devices', icon: Camera },
  detection: { accent: 'detection', icon: ScanEye },
  cluster: { accent: 'cluster', icon: Server },
  administration: { accent: 'admin', icon: ShieldCheck },
}
