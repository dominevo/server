/**
 * z2m-sections — the app's navigation as data, pure: the sections the viewer's `AppSections` draws
 * (Devices, Pairing, Network, in that order), the one it opens on, and which block of the former
 * single page lives in which section. No React, no host module: specced on its own.
 */
import type { MeshFeatures } from '@dominevo/types'

export type Z2mSectionId = 'devices' | 'pairing' | 'network'

export interface Z2mSection {
  readonly id: Z2mSectionId
  /** A key of the app catalog. */
  readonly labelKey: string
  /** A glyph of the viewer's icon catalog (the bar draws it; a section without one is refused). */
  readonly icon: string
}

/** Bar order. */
export const Z2M_SECTIONS: readonly Z2mSection[] = [
  { id: 'devices', labelKey: 'z2m.sections.devices', icon: 'cpu' },
  { id: 'pairing', labelKey: 'z2m.sections.pairing', icon: 'radio' },
  { id: 'network', labelKey: 'z2m.sections.network', icon: 'network' },
]

export const Z2M_INITIAL_SECTION: Z2mSectionId = 'devices'

/** The blocks the app drew on its one page. */
export type Z2mBlock = 'nodes' | 'join' | 'kpi' | 'scan'

/** Where each block lives now. */
export const Z2M_BLOCK_SECTION: Readonly<Record<Z2mBlock, Z2mSectionId>> = {
  nodes: 'devices',
  join: 'pairing',
  kpi: 'network',
  scan: 'network',
}

/**
 * The sections this network offers. Pairing is how a device is added: a network that cannot permit
 * join has nothing to show there, and a control that leads nowhere is not rendered.
 */
export function sectionsFor(features: MeshFeatures): readonly Z2mSection[] {
  return Z2M_SECTIONS.filter((s) => s.id !== 'pairing' || features.supportsJoin)
}
