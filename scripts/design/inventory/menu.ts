/** The entries of the menu, from the table the sidebar itself is built from. */
import { FRAME_AREA } from './areas.js'
import type { InventoryEntry } from './model.js'
import { ADMIN_ONLY, type NeededCapability } from './routes.js'

const NAV_FILE = 'packages/addon-admin-ui/src/lib/nav-data.ts'

export interface MenuItem {
  readonly labelKey: string
  readonly fallback: string
  readonly path: string
  readonly adminOnly?: boolean
  readonly hiddenWhenEmbedded?: boolean
}

export interface MenuSection {
  readonly labelKey: string | null
  readonly fallback: string
  readonly items: readonly MenuItem[]
}

export function menuEntries(
  sections: readonly MenuSection[],
  needed: NeededCapability,
  textOf: (key: string) => string | null,
): readonly InventoryEntry[] {
  return sections.flatMap((section) => {
    const group = section.labelKey === null ? null : (textOf(section.labelKey) ?? section.fallback)
    return section.items.map((item): InventoryEntry => {
      const name = textOf(item.labelKey) ?? item.fallback
      const capability = needed[item.path]
      const shownWhen = [
        ...(item.adminOnly === true ? [ADMIN_ONLY] : []),
        ...(item.hiddenWhenEmbedded === true
          ? ['the admin is not open inside the viewer app']
          : []),
        ...(capability === undefined
          ? []
          : [`an installed addon provides "${capability}"; greyed without one`]),
      ]
      return {
        id: `menu:${item.path}`,
        kind: 'menu',
        area: FRAME_AREA,
        parent: 'page:frame',
        name: group === null ? name : `${group} > ${name}`,
        can: `Go to "${name}" from the menu`,
        where: { file: NAV_FILE, line: 1 },
        ...(shownWhen.length > 0 && { shownWhen }),
      }
    })
  })
}
