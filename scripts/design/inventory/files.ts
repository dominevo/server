/** The one file in the repository that a person keeps: where each page, tab and window goes in v2. */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { type Checklist, type ParsedChecklist, parseChecklist } from './checklist.js'
import type { InventoryEntry } from './model.js'

export const DESTINATIONS_FILE = 'scripts/design/inventory/destinations.json'

export const readDestinations = (root: string): ParsedChecklist =>
  parseChecklist(JSON.parse(readFileSync(path.join(root, DESTINATIONS_FILE), 'utf8')))

const ABOUT =
  'Kept by hand: where each page, tab and window of the admin UI goes in v2. How: docs/ui/design-inventory.md'

export const destinationsText = ({ strict, groups }: Checklist): string =>
  `${JSON.stringify({ about: ABOUT, strict, groups }, null, 2)}\n`

export const writeDestinations = (root: string, checklist: Checklist): void =>
  writeFileSync(path.join(root, DESTINATIONS_FILE), destinationsText(checklist))

/** The whole generated list, one entry on each line. It goes into the export, never into git. */
export const inventoryText = (entries: readonly InventoryEntry[]): string =>
  `{ "entries": [\n${entries.map((entry) => JSON.stringify(entry)).join(',\n')}\n] }\n`
