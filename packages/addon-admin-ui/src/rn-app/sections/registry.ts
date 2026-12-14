/**
 * registry — the Admin app's sections, in bar order. The ONE place a section is wired:
 *
 *   1. the section lives in `sections/<Name>Section.tsx` (its screens in a folder of its own, like `home/`);
 *   2. its strings live in `i18n/strings/<id>.ts`, every key prefixed with `<id>.`;
 *   3. its bar label is `shell.sections.<id>`.
 *
 * The host draws at most four sections; Settings is not one of them (it is the bar's own entry).
 */
import type React from 'react'
import type { KitIconName } from '@dominevo/viewer-kit'
import { DevicesSection } from './DevicesSection.js'
import { HomeSection } from './HomeSection.js'
import { IntegrationsSection } from './IntegrationsSection.js'
import { SystemSection } from './SystemSection.js'

export interface AdminSectionDef {
  readonly id: string
  /** A glyph the host's bar knows (`kitIconFor`): an unknown name draws the neutral glyph. */
  readonly icon: KitIconName
  readonly labelKey: string
  readonly Component: () => React.JSX.Element
}

export const ADMIN_SECTIONS: readonly AdminSectionDef[] = [
  { id: 'home', icon: 'home', labelKey: 'shell.sections.home', Component: HomeSection },
  { id: 'devices', icon: 'monitor', labelKey: 'shell.sections.devices', Component: DevicesSection },
  {
    id: 'integrations',
    icon: 'plug',
    labelKey: 'shell.sections.integrations',
    Component: IntegrationsSection,
  },
  { id: 'system', icon: 'cpu', labelKey: 'shell.sections.system', Component: SystemSection },
]

export const INITIAL_SECTION = 'home'
