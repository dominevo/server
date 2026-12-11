/**
 * ccu-sections — the app's navigation as data, pure: the four sections the viewer's `AppSections`
 * draws (Devices, Rooms, Automations, Overview, in that order), the one it opens on, and where each
 * of the seven former tabs lives now. No React, no host module: specced on its own.
 */

export type CcuSectionId = 'devices' | 'rooms' | 'automations' | 'overview'

export interface CcuSection {
  readonly id: CcuSectionId
  /** A key of the app catalog. */
  readonly labelKey: string
  /** A glyph of the viewer's icon catalog (the bar draws it; a section without one is refused). */
  readonly icon: string
}

/** Bar order. At most four: a fifth destination is an action inside a section. */
export const CCU_SECTIONS: readonly CcuSection[] = [
  { id: 'devices', labelKey: 'app.sections.devices', icon: 'cpu' },
  { id: 'rooms', labelKey: 'app.sections.rooms', icon: 'house' },
  { id: 'automations', labelKey: 'app.sections.automations', icon: 'workflow' },
  { id: 'overview', labelKey: 'app.sections.overview', icon: 'activity' },
]

export const CCU_INITIAL_SECTION: CcuSectionId = 'devices'

/** The seven tabs the app drew before it moved onto the sections. */
export type FormerTab =
  | 'overview'
  | 'devices'
  | 'programs'
  | 'links'
  | 'heating'
  | 'rooms'
  | 'pairing'

/** How a former tab is reached now. */
export type TabPlacementKind =
  /** The section itself. */
  | 'section'
  /** A kind of the section's one table, picked with its Kind filter. */
  | 'kind-filter'
  /** The section toolbar's `+`, which opens a pushed screen. */
  | 'toolbar-add'
  /** Inside each room's pushed screen, and at the top of the section for what no room holds. */
  | 'per-room-and-top'

export interface TabPlacement {
  readonly section: CcuSectionId
  readonly kind: TabPlacementKind
}

export const FORMER_TAB_PLACEMENT: Readonly<Record<FormerTab, TabPlacement>> = {
  overview: { section: 'overview', kind: 'section' },
  devices: { section: 'devices', kind: 'section' },
  pairing: { section: 'devices', kind: 'toolbar-add' },
  rooms: { section: 'rooms', kind: 'section' },
  heating: { section: 'rooms', kind: 'per-room-and-top' },
  programs: { section: 'automations', kind: 'kind-filter' },
  links: { section: 'automations', kind: 'kind-filter' },
}
