/**
 * Sidebar docking for addon pages (pure).
 *
 * An addon page declaration may carry `section`: a well-known section id
 * (`'detection' | 'cluster' | 'administration'`, a legacy set that
 * `LEGACY_DOCK` maps onto the cameras and system sections until Task 2 adds
 * the `cameras | connections | system` ids) to render inside that
 * built-in sidebar group, or any other string to create/join a CUSTOM
 * section (labelled by `sectionLabel`, first declaration wins, falling
 * back to the id). Pages without `section` land in the legacy
 * "Addon Pages" group.
 */
import type { AppNavSection } from '@dominevo/types'
import type { AddonPageInfo } from './addon-pages-flatten'

export const WELL_KNOWN_PAGE_SECTIONS = ['detection', 'cluster', 'administration'] as const
export type WellKnownPageSection = (typeof WELL_KNOWN_PAGE_SECTIONS)[number]

export interface CustomPageSection {
  readonly id: string
  readonly label: string
  readonly pages: readonly AddonPageInfo[]
}

export interface PartitionedAddonPages {
  /** Pages docked into a built-in sidebar group. */
  readonly known: ReadonlyMap<WellKnownPageSection, readonly AddonPageInfo[]>
  /** Addon-created sections, in first-seen order. */
  readonly custom: readonly CustomPageSection[]
  /** Pages with no `section` — the legacy "Addon Pages" group. */
  readonly ungrouped: readonly AddonPageInfo[]
}

function isWellKnown(section: string): section is WellKnownPageSection {
  return (WELL_KNOWN_PAGE_SECTIONS as readonly string[]).includes(section)
}

export function partitionAddonPages(pages: readonly AddonPageInfo[]): PartitionedAddonPages {
  const known = new Map<WellKnownPageSection, AddonPageInfo[]>()
  const custom = new Map<string, { label: string; pages: AddonPageInfo[] }>()
  const ungrouped: AddonPageInfo[] = []

  for (const page of pages) {
    const section = page.section?.trim()
    if (section === undefined || section.length === 0) {
      ungrouped.push(page)
      continue
    }
    if (isWellKnown(section)) {
      const bucket = known.get(section) ?? []
      bucket.push(page)
      known.set(section, bucket)
      continue
    }
    const existing = custom.get(section)
    if (existing) {
      existing.pages.push(page)
    } else {
      custom.set(section, {
        label: page.sectionLabel?.trim() || section,
        pages: [page],
      })
    }
  }

  return {
    known,
    custom: [...custom.entries()].map(([id, entry]) => ({
      id,
      label: entry.label,
      pages: entry.pages,
    })),
    ungrouped,
  }
}

/**
 * The built-in sidebar sections an addon page's legacy well-known `section` id
 * docks into. A bridge until Task 2 of planning#959 adds the
 * `cameras | connections | system` ids to the page declaration.
 */
const LEGACY_DOCK: Readonly<Record<string, readonly WellKnownPageSection[]>> = {
  cameras: ['detection'],
  system: ['cluster', 'administration'],
}

/** The addon pages that dock into the built-in section `key`. */
export function dockedPages(parts: PartitionedAddonPages, key: string): readonly AddonPageInfo[] {
  const ids = LEGACY_DOCK[key] ?? []
  return ids.flatMap((id) => parts.known.get(id) ?? [])
}

/** The id of the nav section a custom addon section becomes. */
const CUSTOM_SECTION_PREFIX = 'addon-section:'
/** The id of the nav section the legacy "no section" pages become. */
export const UNGROUPED_PAGES_SECTION_ID = 'addon-pages'

type AppNavItem = AppNavSection['items'][number]

function pageNavItem(page: AddonPageInfo): AppNavItem {
  return {
    // The same route the admin sidebar navigates to for this page.
    id: page.path,
    label: { key: `addonPage.${page.addonId}.${page.id}`, fallback: page.label },
    icon: page.icon,
    path: page.path,
    adminOnly: true,
  }
}

/**
 * The admin sidebar's grouping of addon pages, as nav sections for the shell:
 * well-known `section` ids dock into the built-in section of that id, custom
 * ones become their own section, pages with no `section` join "Addon Pages".
 * Built-in sections come back untouched when no page targets them.
 */
export function appendAddonPageNav(
  base: readonly AppNavSection[],
  pages: readonly AddonPageInfo[],
): AppNavSection[] {
  const parts = partitionAddonPages(pages)
  const docked = base.map((section) => {
    const extra = dockedPages(parts, section.id)
    return extra.length === 0
      ? section
      : { ...section, items: [...section.items, ...extra.map(pageNavItem)] }
  })
  const custom = parts.custom.map((section) => ({
    id: `${CUSTOM_SECTION_PREFIX}${section.id}`,
    label: { key: `addonSection.${section.id}`, fallback: section.label },
    items: section.pages.map(pageNavItem),
  }))
  const ungrouped =
    parts.ungrouped.length === 0
      ? []
      : [
          {
            id: UNGROUPED_PAGES_SECTION_ID,
            label: { key: 'nav.addonPages', fallback: 'Addon Pages' },
            items: parts.ungrouped.map(pageNavItem),
          },
        ]
  return [...docked, ...custom, ...ungrouped]
}
