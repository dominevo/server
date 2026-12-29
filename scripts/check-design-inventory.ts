#!/usr/bin/env tsx
/**
 * Design inventory guard (planning#1719): what today's admin UI lets a person see and do is not forgotten in
 * v2. It reads the source again and compares it with `scripts/design/inventory/destinations.json`.
 *
 * It REPORTS, and exits 0: a page, tab or window without a line, a line that names nothing any more, a line
 * twice, a group that cannot be read. It FAILS only for an area the file lists as `strict` (its v2 has
 * started): a page, tab or window there without a destination or with two, a detail that is in none of them
 * and has no line, or anything whose line is still `todo`: nobody has decided.
 * It also fails when the strict areas cannot be known: the file is no checklist, or names an area there is not.
 *
 * Usage: npx tsx scripts/check-design-inventory.ts
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AREAS } from './design/inventory/areas.js'
import { buildInventory } from './design/inventory/build.js'
import {
  doubleLines,
  looseDetails,
  newUnits,
  type ParsedChecklist,
  staleLines,
  undecided,
} from './design/inventory/checklist.js'
import { DESTINATIONS_FILE, readDestinations } from './design/inventory/files.js'
import { type InventoryEntry, isUnit } from './design/inventory/model.js'

export interface InventoryFindings {
  /** They fail the guard. */
  readonly failures: readonly string[]
  /** They are only said. */
  readonly notes: readonly string[]
}

const named = ({ id, name }: InventoryEntry): string => `${id} ("${name}")`

export function inventoryFindings(
  found: readonly InventoryEntry[],
  { checklist, problems }: ParsedChecklist,
): InventoryFindings {
  if (checklist === null) return { failures: problems, notes: [] }
  const areas = new Set([...AREAS.map(({ id }) => id), ...found.map(({ area }) => area)])
  const isStrict = ({ area }: InventoryEntry): boolean => checklist.strict.includes(area)
  const units = newUnits(checklist, found)
  const loose = looseDetails(checklist, found)
  const open = loose.filter((entry) => !isStrict(entry)).length
  const strictIds = new Set(found.filter(isStrict).map(({ id }) => id))
  const twice = doubleLines(checklist)
  const twiceText = (id: string): string => `on two lines: ${id}`
  const newUnit = (entry: InventoryEntry): string => `new, without a destination: ${named(entry)}`
  return {
    failures: [
      ...checklist.strict
        .filter((area) => !areas.has(area))
        .map((area) => `"strict" names an area there is not: ${area}`),
      ...units.filter(isStrict).map(newUnit),
      ...loose
        .filter(isStrict)
        .map((entry) => `in no page, tab or window, and without a destination: ${named(entry)}`),
      ...undecided(checklist, found)
        .filter(isStrict)
        .map((entry) => `still "todo", nobody has decided: ${named(entry)}`),
      ...twice.filter((id) => strictIds.has(id)).map(twiceText),
    ],
    notes: [
      ...problems,
      ...units.filter((entry) => !isStrict(entry)).map(newUnit),
      ...twice.filter((id) => !strictIds.has(id)).map(twiceText),
      ...staleLines(checklist, found).map((id) => `a line for something that is gone: ${id}`),
      ...(open === 0
        ? []
        : [`${open} details are in no page, tab or window, and have no line of their own`]),
    ],
  }
}

const SHOWN = 40

function say(title: string, lines: readonly string[], write: (line: string) => void): void {
  if (lines.length === 0) return
  write(`check-design-inventory: ${title}`)
  for (const line of lines.slice(0, SHOWN)) write(`  ${line}`)
  if (lines.length > SHOWN) write(`  … and ${lines.length - SHOWN} more`)
}

function main(): void {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const found = buildInventory(root)
  const parsed = readDestinations(root)
  const { failures, notes } = inventoryFindings(found, parsed)
  console.log(
    `check-design-inventory: ${found.filter(isUnit).length} pages, tabs and windows; strict areas: ${parsed.checklist?.strict.join(', ') || 'none'}`,
  )
  say(`${notes.length} to look at, none of them fails`, notes, (line) => console.log(line))
  say(`${failures.length} problem(s)`, failures, (line) => console.error(line))
  if (failures.length === 0) return
  console.error(
    `How to fix: "npm run design:inventory -- --accept" gives a new page, tab or window a line as todo in ${DESTINATIONS_FILE}. In a strict area todo fails too: give each line there a destination by hand (design, merged, dropped, pr or done). See docs/ui/design-inventory.md.`,
  )
  process.exitCode = 1
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main()
}
