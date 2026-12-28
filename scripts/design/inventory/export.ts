/** The checklist as pages to read: one for each area, in plain words, with a box to tick for each thing. */
import { areaName, areasOf } from './areas.js'
import { type Checklist, type Group, type PlaceOf, placesOf } from './checklist.js'
import type { EntryKind, InventoryEntry } from './model.js'

export interface ExportedPage {
  readonly file: string
  readonly text: string
}

/** Surfaces have a heading of their own; everything else is a line under one. */
const PLACES: ReadonlySet<EntryKind> = new Set(['page', 'tab', 'dialog', 'part', 'widget'])

const PLACE_WORDS: Readonly<Partial<Record<EntryKind, string>>> = {
  page: 'Page',
  tab: 'Tab',
  dialog: 'Window over the page',
  part: 'Part used on many pages',
  widget: 'Widget',
}

const LISTS: readonly (readonly [EntryKind, string])[] = [
  ['menu', 'In the menu'],
  ['action', 'What a person can do'],
  ['form', 'What can be filled in'],
  ['live', 'What moves or updates by itself'],
  ['data', 'What is shown'],
  ['unknown', 'Found, not understood: ask a developer'],
]

const FLAGS: Readonly<Record<string, string>> = {
  adminOnly: 'the person is an administrator',
  cameraOnly: 'the device is a camera',
}
const SENTENCE = /^(the|an|a|it) [a-z]/

/** A condition in words; one the generator only has in code is said to be there, not shown. */
export const conditionInWords = (shownWhen: readonly string[]): string => {
  const said = shownWhen.map((one) => FLAGS[one] ?? (SENTENCE.test(one) ? one : null))
  const known = said.filter((one) => one !== null)
  const rest = known.length < said.length ? ['in some cases only'] : []
  return [...known.map((one) => `when ${one}`), ...rest].join(', ')
}

/** The notes for developers in the reference, taken out: brackets, and what follows a dash. */
export const inPlainWords = (text: string): string =>
  text
    .replaceAll('(no label)', '')
    .replaceAll(/\s*\((?:[^()]|\([^()]*\))*\)/g, '')
    .replace(/ [—–] .*$/s, '')
    .replaceAll(/\s+([,.;:])/g, '$1')
    .trim()
    .replace(/([^.!?…])$/, '$1.')

/** `Save (Device manager)`: the part of the server is no word of the person. */
const nameOf = ({ kind, name }: InventoryEntry): string =>
  kind === 'action' ? name.replace(/ \([^()]*\)$/, '') : name

type Names = ReadonlyMap<string, string>
const NAMED = 5

function alsoFrom(ids: readonly string[], names: Names): string {
  const known = [...new Set(ids.map((id) => names.get(id) ?? id))]
  const more = known.length - NAMED
  return known.slice(0, NAMED).join('; ') + (more > 0 ? `; and ${more} more` : '')
}

function decided(group: Group | null): string {
  switch (group?.to) {
    case 'design':
      return ' — being designed'
    case 'merged':
      return ` — goes into: ${group.place}`
    case 'dropped':
      return ` — left out: ${group.reason}`
    case 'pr':
      return ` — being built (${group.number})`
    case 'done':
      return ' — done'
    default:
      return ''
  }
}

const SETTLED: ReadonlySet<string> = new Set(['merged', 'dropped', 'done'])

export function exportPages(
  entries: readonly InventoryEntry[],
  checklist: Checklist,
): readonly ExportedPage[] {
  const names: Names = new Map(entries.map(({ id, name }) => [id, name]))
  const placeOf = placesOf(checklist, entries)
  const pages = areasOf(entries).map((area) => {
    const own = entries.filter((entry) => entry.area === area)
    return { area, own, page: { file: `${area}.md`, text: areaPage(area, own, placeOf, names) } }
  })
  const lines = pages.map(({ area, own }) => {
    const settled = own.filter((one) => SETTLED.has(placeOf(one)?.to ?? ''))
    return `- [${areaName(area)}](${area}.md): ${own.length} things, ${settled.length} settled`
  })
  const index = `# Everything the admin UI does today\n\n${INTRODUCTION}\n\n${lines.join('\n')}\n`
  return [{ file: 'index.md', text: index }, ...pages.map(({ page }) => page)]
}

const INTRODUCTION = [
  'One page for each area. Each box is one thing a person can see or do today.',
  'The list says what must stay possible. It does not say how it must look, or that it must stay where it is.',
  'A ticked box is settled: done, moved into another place, or left out with the reason.',
].join('\n')

function areaPage(
  area: string,
  own: readonly InventoryEntry[],
  placeOf: PlaceOf,
  names: Names,
): string {
  const ids = new Set(own.map(({ id }) => id))
  const isTop = (entry: InventoryEntry): boolean => entry.parent === null || !ids.has(entry.parent)
  const line = (entry: InventoryEntry): string => {
    const group = placeOf(entry)
    const box = SETTLED.has(group?.to ?? '') ? '[x]' : '[ ]'
    const asks =
      entry.destructive === 'asks'
        ? ` (asks first${entry.question === undefined ? '' : `: "${entry.question}"`})`
        : ''
    const removes = entry.destructive === 'no-question' ? ' (removes something)' : ''
    const said = entry.can === entry.name ? '' : `: ${inPlainWords(entry.can)}`
    return `- ${box} **${nameOf(entry)}**${said}${asks}${removes}${decided(group)}`
  }
  const lists = (inside: readonly InventoryEntry[]): readonly string[] =>
    LISTS.flatMap(([kind, title]) => {
      const some = inside.filter((entry) => entry.kind === kind)
      return some.length === 0 ? [] : [`${title}:`, '', ...some.map(line), '']
    })
  const place = (entry: InventoryEntry, depth: number): readonly string[] => {
    const inside = own.filter(({ parent }) => parent === entry.id)
    return [
      `${'#'.repeat(Math.min(depth, 6))} ${PLACE_WORDS[entry.kind] ?? ''}: ${entry.name}`,
      '',
      line(entry),
      ...details(entry, names),
      '',
      ...lists(inside),
      ...inside.filter(({ kind }) => PLACES.has(kind)).flatMap((one) => place(one, depth + 1)),
    ]
  }
  const top = own.filter(isTop)
  const text = [
    `# ${areaName(area)}`,
    '',
    ...lists(top),
    ...top.filter(({ kind }) => PLACES.has(kind)).flatMap((one) => place(one, 2)),
  ].join('\n')
  return `${text.trimEnd()}\n`
}

function details(entry: InventoryEntry, names: Names): readonly string[] {
  const told = (title: string, list: readonly string[] | undefined): readonly string[] =>
    list === undefined ? [] : [`  - ${title}: ${list.join('; ')}`]
  const shown = conditionInWords(entry.shownWhen ?? [])
  return [
    ...(shown === '' ? [] : [`  - Shown ${shown}`]),
    ...told('Divided into', entry.sections),
    ...told('Values shown', entry.shows),
    ...told('Columns', entry.columns),
    ...told('Buttons and links', entry.controls),
    ...(entry.alsoIn === undefined ? [] : [`  - Also in: ${alsoFrom(entry.alsoIn, names)}`]),
  ]
}
