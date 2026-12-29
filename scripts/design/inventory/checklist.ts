/**
 * Where each thing of today's admin UI goes in v2, kept by hand. Every page, tab and window has a line of
 * its own; a detail inside one follows it, unless it has a line too.
 */
import { z } from 'zod'
import { areaName, areasOf } from './areas.js'
import { type InventoryEntry, isUnit } from './model.js'

const written = (what: string) => z.string().trim().min(1, `${what} is missing`)
const NAMED = {
  entries: z.array(written('an entry')).min(1, 'a group names at least one entry'),
  note: z.string().optional(),
}

const GroupSchema = z.discriminatedUnion('to', [
  z.strictObject({ to: z.literal('todo'), ...NAMED }),
  z.strictObject({ to: z.literal('design'), ...NAMED }),
  z.strictObject({
    to: z.literal('merged'),
    ...NAMED,
    place: written('"place", where in v2,'),
  }),
  z.strictObject({
    to: z.literal('dropped'),
    ...NAMED,
    reason: written('"reason"'),
    approved: z.iso.date('"approved", the day the operator said yes (YYYY-MM-DD), is missing'),
  }),
  z.strictObject({ to: z.literal('pr'), ...NAMED, number: z.int().positive() }),
  z.strictObject({ to: z.literal('done'), ...NAMED }),
])

/** `entries` holds ids: a page, a tab or a window, or a detail that goes elsewhere than what it is in. */
export type Group = z.infer<typeof GroupSchema>
export type Destination = Group['to']
export interface Checklist {
  /** The areas whose v2 has started: there, something without a destination, or still `todo`, fails the guard. */
  readonly strict: readonly string[]
  readonly groups: readonly Group[]
}

export const DESTINATIONS: readonly Destination[] = [
  'todo',
  'design',
  'merged',
  'dropped',
  'pr',
  'done',
]

const FileSchema = z.strictObject({
  about: z.string().optional(),
  strict: z.array(z.string()),
  groups: z.array(z.unknown()),
})

export interface ParsedChecklist {
  /** `null`: the file is not a checklist, so not even its strict areas are known. */
  readonly checklist: Checklist | null
  readonly problems: readonly string[]
}

/** Every group that can be read, and what is wrong with the others. */
export function parseChecklist(value: unknown): ParsedChecklist {
  const file = FileSchema.safeParse(value)
  if (!file.success) {
    return { checklist: null, problems: ['the file is not { "strict": [ … ], "groups": [ … ] }'] }
  }
  const read = file.data.groups.map((group, index) => ({
    index,
    result: GroupSchema.safeParse(group),
  }))
  return {
    checklist: {
      strict: file.data.strict,
      groups: read.flatMap(({ result }) => (result.success ? [result.data] : [])),
    },
    problems: read.flatMap(({ index, result }) =>
      result.success
        ? []
        : result.error.issues.map(
            ({ path, message }) => `group ${index + 1}, ${path.join('.') || 'itself'}: ${message}`,
          ),
    ),
  }
}

export type PlaceOf = (entry: InventoryEntry) => Group | null

/**
 * The destination of an entry: its own line, or else that of what it is in. A page, tab or window never
 * takes one from its parent, so a new one is seen even inside a page that is decided.
 */
export function placesOf(checklist: Checklist, all: readonly InventoryEntry[]): PlaceOf {
  const own = new Map(
    checklist.groups.flatMap((group) => group.entries.map((id) => [id, group] as const)),
  )
  const byId = new Map(all.map((entry) => [entry.id, entry]))
  const placeOf: PlaceOf = (entry) => {
    const line = own.get(entry.id)
    if (line !== undefined) return line
    const parent = entry.parent === null ? undefined : byId.get(entry.parent)
    return isUnit(entry) || parent === undefined ? null : placeOf(parent)
  }
  return placeOf
}

const idsIn = ({ groups }: Checklist): readonly string[] => groups.flatMap(({ entries }) => entries)

/** Pages, tabs and windows without a line of their own. */
export function newUnits(
  checklist: Checklist,
  all: readonly InventoryEntry[],
): readonly InventoryEntry[] {
  const named = new Set(idsIn(checklist))
  return all.filter((entry) => isUnit(entry) && !named.has(entry.id))
}

/**
 * Details no page, tab or window contains (a settings form an addon brings, a part used on many pages), and
 * without a line: there is nothing they could follow.
 */
export function looseDetails(
  checklist: Checklist,
  all: readonly InventoryEntry[],
): readonly InventoryEntry[] {
  const named = new Set(idsIn(checklist))
  return all.filter((entry) => !isUnit(entry) && entry.parent === null && !named.has(entry.id))
}

/** What has a line, and the line says that nobody has decided. */
export function undecided(
  checklist: Checklist,
  all: readonly InventoryEntry[],
): readonly InventoryEntry[] {
  const open = new Set(
    checklist.groups.flatMap(({ to, entries }) => (to === 'todo' ? entries : [])),
  )
  return all.filter(({ id }) => open.has(id))
}

/** Lines that name nothing there is. */
export function staleLines(
  checklist: Checklist,
  all: readonly InventoryEntry[],
): readonly string[] {
  const now = new Set(all.map(({ id }) => id))
  return idsIn(checklist).filter((id) => !now.has(id))
}

/** Ids on more than one line. */
export function doubleLines(checklist: Checklist): readonly string[] {
  const ids = idsIn(checklist)
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))]
}

type OpenGroup = Extract<Group, { to: 'todo' }>

/**
 * The checklist with each new page, tab and window as `todo`, in the open group of its area, and without the
 * open lines of what is gone. A line somebody decided is never touched. In a strict area `todo` is not enough:
 * the guard fails until a person gives the new line a destination.
 */
export function withNew(checklist: Checklist, all: readonly InventoryEntry[]): Checklist {
  const gone = new Set(staleLines(checklist, all))
  const fresh = newUnits(checklist, all)
  const added = new Map(
    areasOf(fresh).map((area) => [
      areaName(area),
      fresh.filter((entry) => entry.area === area).map(({ id }) => id),
    ]),
  )
  const kept = checklist.groups.flatMap((group): readonly Group[] => {
    if (group.to !== 'todo') return [group]
    const more = added.get(group.note ?? '') ?? []
    added.delete(group.note ?? '')
    const entries = [...group.entries.filter((id) => !gone.has(id)), ...more]
    return entries.length === 0 ? [] : [{ ...group, entries }]
  })
  const opened = [...added].map(([note, entries]): OpenGroup => ({ to: 'todo', note, entries }))
  return { ...checklist, groups: [...kept, ...opened] }
}
