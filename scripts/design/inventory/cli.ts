#!/usr/bin/env tsx
/**
 * `npm run design:inventory`: what the admin UI lets a person see and do, counted, and what is new.
 *   --accept         gives each new page, tab and window a line in the destinations file, as `todo`
 *   --export [dir]   writes a page to read for each area, and the whole list as inventory.json
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { areaName } from './areas.js'
import { buildInventory } from './build.js'
import {
  type Checklist,
  DESTINATIONS,
  looseDetails,
  newUnits,
  placesOf,
  staleLines,
  withNew,
} from './checklist.js'
import { exportPages } from './export.js'
import { DESTINATIONS_FILE, inventoryText, readDestinations, writeDestinations } from './files.js'
import { ENTRY_KINDS, type InventoryEntry, isUnit, KIND_NAMES } from './model.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const EXPORT_DIR = 'scratchpad/design-inventory'
const SHOWN = 60

const say = (line: string): void => void process.stdout.write(`${line}\n`)

function countsBy(
  entries: readonly InventoryEntry[],
  keyOf: (entry: InventoryEntry) => string,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const entry of entries) counts.set(keyOf(entry), (counts.get(keyOf(entry)) ?? 0) + 1)
  return counts
}

function sayCounts(title: string, rows: readonly (readonly [string, number])[]): void {
  say(`\n${title}`)
  for (const [name, count] of rows) say(`  ${String(count).padStart(5)}  ${name}`)
}

function sayList(title: string, list: readonly string[]): void {
  if (list.length === 0) return
  say(`\n${title}: ${list.length}`)
  for (const one of list.slice(0, SHOWN)) say(`  ${one}`)
  if (list.length > SHOWN) say(`  … and ${list.length - SHOWN} more`)
}

function sayState(checklist: Checklist, found: readonly InventoryEntry[]): void {
  const units = found.filter(isUnit)
  say(`${found.length} entries, ${units.length} of them a page, a tab or a window`)
  const kinds = countsBy(found, ({ kind }) => kind)
  sayCounts(
    'By kind',
    ENTRY_KINDS.map((kind) => [KIND_NAMES[kind], kinds.get(kind) ?? 0]),
  )
  sayCounts('By area', [...countsBy(found, ({ area }) => areaName(area))])
  const placeOf = placesOf(checklist, found)
  const places = countsBy(units, (entry) => placeOf(entry)?.to ?? 'none yet')
  sayCounts(
    'Pages, tabs and windows by destination',
    [...DESTINATIONS, 'none yet'].flatMap((to) =>
      places.has(to) ? [[to, places.get(to) ?? 0]] : [],
    ),
  )
  sayList(
    'New: without a line',
    newUnits(checklist, found).map(({ id }) => id),
  )
  sayList('Lines that name nothing', staleLines(checklist, found))
  say(`\nIn no page, tab or window, and without a line: ${looseDetails(checklist, found).length}`)
}

function writeExport(
  folder: string,
  found: readonly InventoryEntry[],
  checklist: Checklist,
): number {
  const pages = exportPages(found, checklist)
  mkdirSync(folder, { recursive: true })
  for (const { file, text } of pages) writeFileSync(path.join(folder, file), text)
  writeFileSync(path.join(folder, 'inventory.json'), inventoryText(found))
  return pages.length
}

function main(): void {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { accept: { type: 'boolean' }, export: { type: 'boolean' } },
  })
  const { checklist, problems } = readDestinations(ROOT)
  sayList(`Problems in ${DESTINATIONS_FILE}`, problems)
  if (checklist === null) {
    process.exitCode = 1
    return
  }
  const found = buildInventory(ROOT)
  sayState(checklist, found)

  if (values.accept === true) {
    if (problems.length > 0) {
      say(`\nNothing written: correct ${DESTINATIONS_FILE} first, or a group would be lost.`)
      process.exitCode = 1
      return
    }
    writeDestinations(ROOT, withNew(checklist, found))
    say(`\nWritten: ${DESTINATIONS_FILE}`)
  }
  if (values.export === true) {
    const folder = path.resolve(ROOT, positionals[0] ?? EXPORT_DIR)
    const pages = writeExport(folder, found, checklist)
    say(`\n${pages} pages written, start at ${path.join(folder, 'index.md')}`)
  }
}

main()
