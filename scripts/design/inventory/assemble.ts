/** From what a walk wrote down to the entries of the inventory, each with an id that lasts. */
import type { MethodAccess } from './api.js'
import {
  areaOfPath,
  addonAreaId,
  FRAME_AREA,
  OTHER_AREA,
  SHARED_AREA,
  WIDGET_AREA,
} from './areas.js'
import { type EntryKind, humanize, type InventoryEntry, slugOf } from './model.js'
import { HUMAN_NAMES } from './names.js'
import { LIVE_WORDS, partOf } from './primitives.js'
import { destructiveOf, type Surface, type SurfaceKind, type UnknownFact } from './surfaces.js'

export const FRAME_KEY = 'frame'

export interface AssembleInput {
  readonly surfaces: Iterable<Surface>
  readonly accessOf: MethodAccess
  readonly describe: (method: string) => string | null
}

const SURFACE_CAN: Readonly<Record<SurfaceKind, (name: string) => string>> = {
  page: (name) => `Open the page "${name}"`,
  tab: (name) => `Go to "${name}"`,
  dialog: (name) => `Work in the window "${name}", opened over the page`,
  part: (name) => name,
  widget: (name) => `See and use the widget "${name}"`,
}

/** Two dialogs with one title are told apart by their component, both of them. */
function dialogKeys(surfaces: readonly Surface[]): ReadonlyMap<Surface, string> {
  const dialogs = surfaces.filter(({ kind }) => kind === 'dialog')
  const count = (list: readonly string[], key: string) => list.filter((one) => one === key).length
  const plain = dialogs.map(({ key }) => key)
  const named = dialogs.map(({ key, owner }) =>
    count(plain, key) > 1 && key !== `@${owner}` ? `${key}~${owner}` : key,
  )
  return new Map(
    dialogs.map((dialog, index) => {
      const key = named[index] ?? dialog.key
      const before = count(named.slice(0, index), key)
      return [dialog, before === 0 ? key : `${key}~${before + 1}`]
    }),
  )
}

export function assemble(input: AssembleInput): readonly InventoryEntry[] {
  const surfaces = [...input.surfaces]
  const dialogs = dialogKeys(surfaces)
  const bodies = new Map<Surface, string>()
  const bodyOf = (surface: Surface): string => {
    const known = bodies.get(surface)
    if (known !== undefined) return known
    const own = surface.key.slice(surface.parent?.key.length ?? 0)
    const body =
      surface.kind === 'tab' && surface.parent !== null
        ? `${bodyOf(surface.parent)}${own}`
        : (dialogs.get(surface) ?? surface.key)
    bodies.set(surface, body)
    return body
  }
  const idOf = (surface: Surface): string => `${surface.kind}:${bodyOf(surface)}`
  return surfaces.flatMap((surface) => {
    const area = areaOf(surface)
    return [ownEntry(surface, area, idOf), ...contents(surface, area, idOf(surface), input)]
  })
}

/** A dialog is in the area of the first page that opens it. */
export function areaOf(surface: Surface): string {
  if (surface.kind === 'page') {
    if (surface.key === FRAME_KEY) return FRAME_AREA
    return surface.addon === null ? areaOfPath(surface.key) : addonAreaId(surface.key)
  }
  if (surface.kind === 'widget') return WIDGET_AREA
  return surface.parent === null ? SHARED_AREA : areaOf(surface.parent)
}

function ownEntry(
  surface: Surface,
  area: string,
  idOf: (surface: Surface) => string,
): InventoryEntry {
  const { kind, where, parent, shownWhen, addon, alsoIn, controls, sections, shows, columns } =
    surface
  const name = HUMAN_NAMES[idOf(surface)] ?? surface.name
  const can = (kind === 'part' ? partOf(surface.key)?.can : null) ?? SURFACE_CAN[kind](name)
  return {
    id: idOf(surface),
    kind,
    area,
    parent: parent === null ? null : idOf(parent),
    name,
    can,
    where,
    ...(shownWhen.length > 0 && { shownWhen }),
    ...(alsoIn.size > 0 && { alsoIn: [...alsoIn].map(idOf).toSorted() }),
    ...(sections.size > 0 && { sections: [...sections] }),
    ...(shows.size > 0 && { shows: [...shows] }),
    ...(columns.size > 0 && { columns: [...columns] }),
    ...(controls.size > 0 && { controls: [...controls] }),
    ...(addon !== null && { addon }),
  }
}

type Part = Pick<InventoryEntry, 'name' | 'can' | 'where'> & Partial<InventoryEntry>

function contents(
  surface: Surface,
  area: string,
  parent: string,
  input: AssembleInput,
): readonly InventoryEntry[] {
  const { addon } = surface
  const entry = (kind: EntryKind, id: string, part: Part): InventoryEntry => ({
    id: `${parent}::${id}`,
    kind,
    area,
    parent,
    ...part,
    ...(addon !== null && { addon }),
  })
  const actions = [...surface.actions.values()].map((fact) => {
    const [router = '', method = ''] = fact.method.split('.')
    const plain = humanize(method === '' ? fact.method : method)
    const destructive = destructiveOf(fact, input.accessOf(fact.method))
    return entry('action', `action:${fact.method}`, {
      name: method === '' ? (fact.label ?? plain) : `${fact.label ?? plain} (${humanize(router)})`,
      can: input.describe(fact.method) ?? plain,
      where: fact.where,
      api: [fact.method],
      ...(destructive !== null && { destructive }),
      ...(fact.question && { question: fact.question }),
    })
  })
  const live = [...surface.live.values()].map(({ type, owner, where }) =>
    entry('live', `${slugOf(type)}:${slugOf(owner)}`, {
      name: `${humanize(owner)} (${type})`,
      can: LIVE_WORDS[type],
      where,
    }),
  )
  return [...forms(surface, entry), ...actions, ...live, ...information(surface, entry, input)]
}

type MakeEntry = (kind: EntryKind, id: string, part: Part) => InventoryEntry

function forms(surface: Surface, entry: MakeEntry): readonly InventoryEntry[] {
  const drawn = [...surface.forms.values()].map(({ owner, where, sources }) => {
    // The rest of what the page reads on the way to the schema is not where the schema is from.
    const api = [...sources].filter((one) => /schema|settings|config|form/i.test(one)).toSorted()
    return entry('form', `schema-form:${api[0] ?? slugOf(owner)}`, {
      name: `Settings form on "${surface.name}"`,
      can: 'Fill in and save the settings described by the server or an addon',
      where,
      ...(api.length > 0 && { api }),
    })
  })
  const [first] = surface.fields.values()
  if (first === undefined) return unique(drawn)
  const fields = [...surface.fields.keys()]
  const written = entry('form', 'form', {
    name: `What can be filled in on "${surface.name}"`,
    can: `Fill in, choose or filter by: ${fields.join(', ')}`,
    where: first.where,
    fields,
  })
  return [written, ...unique(drawn)]
}

/** Two forms of one source on one page are one source. */
const unique = (entries: readonly InventoryEntry[]): readonly InventoryEntry[] => [
  ...new Map(entries.toReversed().map((entry) => [entry.id, entry])).values(),
]

/** One entry for each part of the server a page reads, with the methods. */
function information(
  surface: Surface,
  entry: MakeEntry,
  { describe }: AssembleInput,
): readonly InventoryEntry[] {
  const methods = [...surface.data.keys()].toSorted()
  const routerOf = (method: string): string => method.split('.')[0] ?? method
  return [...new Set(methods.map(routerOf))].flatMap((router) => {
    const api = methods.filter((method) => routerOf(method) === router)
    const where = surface.data.get(api[0] ?? '')
    if (where === undefined) return []
    const told = api.flatMap((method) => describe(method) ?? [])
    return [
      entry('data', `data:${router}`, {
        name: humanize(router),
        can:
          told.length > 0 ? told.join(' ') : `See what the server says about: ${humanize(router)}`,
        where,
        api,
      }),
    ]
  })
}

/** What was found and not understood: kept, with the place, for a person to look at. */
export function unknownEntries(facts: Iterable<UnknownFact>): readonly InventoryEntry[] {
  const seen = new Map<string, number>()
  return [...facts].map(({ owner, what, where, surface }) => {
    const base = `unknown:${owner}:${slugOf(what).slice(0, 60)}`
    const before = seen.get(base) ?? 0
    seen.set(base, before + 1)
    return {
      id: before === 0 ? base : `${base}~${before + 1}`,
      kind: 'unknown',
      area: surface === null ? OTHER_AREA.id : areaOf(surface),
      parent: null,
      name: `${humanize(owner)}: ${what}`,
      can: 'Not understood by the generator: a person has to look',
      where,
    }
  })
}
