/** What the site shows, in the order it shows it: a section for each widget of each system. */
import type { ApprovedDrawing } from './approved.js'
import type { CatalogueEntry, Look, SystemId, Use } from './model.js'
import { SYSTEMS } from './model.js'

export interface SitePicture {
  readonly look: Look
  /** From the page. `null` when this run has no such picture: the page says so. */
  readonly href: string | null
  /** In CSS pixels. */
  readonly width: number
  readonly height: number
}

export type SiteStatus =
  | { readonly kind: 'built'; readonly use: Use }
  | {
      readonly kind: 'approved'
      readonly issue: number
      readonly date: string
      readonly note?: string | undefined
    }

export interface SiteEntry {
  readonly id: string
  readonly name: string
  readonly group: string
  readonly sheet: boolean
  readonly status: SiteStatus
  readonly pictures: readonly SitePicture[]
}

export interface SiteWidget {
  readonly system: SystemId
  readonly systemName: string
  readonly name: string
  /** The same for a widget of that name on every system. */
  readonly slug: string
  readonly entries: readonly SiteEntry[]
}

export const slugOf = (name: string): string =>
  name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '')

export type PictureOf = (entry: CatalogueEntry, name: string, look: Look) => SitePicture
export type ApprovedPictureOf = (drawing: ApprovedDrawing, file: string, look: Look) => SitePicture

export interface SiteInput {
  readonly entries: readonly CatalogueEntry[]
  readonly approved: readonly ApprovedDrawing[]
  readonly pictureOf: PictureOf
  readonly approvedPictureOf: ApprovedPictureOf
}

const APPROVED_GROUP = 'Approved, not built yet'

function builtEntry(entry: CatalogueEntry, pictureOf: PictureOf): SiteEntry {
  const { id, name, group, sheet, use, pictures } = entry
  return {
    id,
    name,
    group,
    sheet,
    status: { kind: 'built', use },
    pictures: pictures.map((picture) => pictureOf(entry, picture.name, picture.look)),
  }
}

function approvedEntry(drawing: ApprovedDrawing, pictureOf: ApprovedPictureOf): SiteEntry {
  const { id, name, issue, approved, note, pictures } = drawing
  return {
    id,
    name,
    group: APPROVED_GROUP,
    sheet: false,
    status: { kind: 'approved', issue, date: approved, note },
    pictures: pictures.map(({ file, look }) => pictureOf(drawing, file, look)),
  }
}

/** Approved drawings come first in the widget they are of, and make a section of their own for a new one. */
export function siteWidgets(input: SiteInput): readonly SiteWidget[] {
  return SYSTEMS.flatMap((system) => {
    const built = input.entries.filter((entry) => entry.system === system.id)
    const drawn = input.approved.filter((drawing) => drawing.system === system.id)
    const names = new Map(
      [...built.map(({ widgetName }) => widgetName), ...drawn.map(({ widget }) => widget)]
        .map((name) => [slugOf(name), name] as const)
        // The first to say it, which is the code when it has the widget.
        .toReversed(),
    )
    return [...names].toReversed().map(([slug, name]) => ({
      system: system.id,
      systemName: system.name,
      name,
      slug,
      entries: [
        ...drawn
          .filter(({ widget }) => slugOf(widget) === slug)
          .map((drawing) => approvedEntry(drawing, input.approvedPictureOf)),
        ...built
          .filter(({ widgetName }) => slugOf(widgetName) === slug)
          .map((entry) => builtEntry(entry, input.pictureOf)),
      ],
    }))
  })
}

export interface EntryGroup {
  readonly name: string
  readonly entries: readonly SiteEntry[]
}

/** Entries under their headings, each heading once, in the order they first come. */
export function groupsOf(entries: readonly SiteEntry[]): readonly EntryGroup[] {
  const names = [...new Set(entries.map(({ group }) => group))]
  return names.map((name) => ({ name, entries: entries.filter(({ group }) => group === name) }))
}
