/**
 * The app icons that exist today, shipped with this package (`icons/`) because
 * an addon author has no checkout of the server. They are copies: the guard
 * `scripts/check-family-icon-copies.ts` fails when one stops matching the app's own file.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
/** `src/icons` and `dist/icons` sit at the same depth under the package. */
const ICONS_DIR = path.resolve(HERE, '..', '..', 'icons')

export interface FamilyIconInfo {
  readonly id: string
  readonly label: string
  readonly draws: string
}

export const FAMILY_ICONS: readonly FamilyIconInfo[] = [
  { id: 'cameras', label: 'Cameras', draws: 'a drop with a camera glyph, ring and dot' },
  { id: 'admin', label: 'Admin', draws: 'a gear with an ink centre, ring and dot' },
  { id: 'dashboards', label: 'Dashboards', draws: 'four tiles, one light, ring and dot' },
  { id: 'media', label: 'Media', draws: 'two tilted cards and a play mark, ring and dot' },
  {
    id: 'notifications',
    label: 'Notifications',
    draws: 'a bell, ring, a badge instead of the dot',
  },
  { id: 'net-tools', label: 'Net tools', draws: 'a terminal window, ring with two square nodes' },
  { id: 'chat', label: 'Chat', draws: 'a speech bubble, no ring' },
  { id: 'calendar', label: 'Calendar', draws: 'a calendar page, no ring' },
  { id: 'intercom', label: 'Intercom', draws: 'an intercom panel, no ring' },
]

export function readFamilyIcon(id: string): string {
  const known = FAMILY_ICONS.find((icon) => icon.id === id)
  if (!known) {
    throw new Error(`Unknown icon: ${id}. Known: ${FAMILY_ICONS.map((i) => i.id).join(', ')}`)
  }
  return fs.readFileSync(path.join(ICONS_DIR, `${known.id}.svg`), 'utf8')
}
