/**
 * The DEFAULT layout of a remote (planning#1340): what `remote.getLayout`
 * answers when no template is linked. It is composed from the built-in palette,
 * keeping only the buttons whose role resolves on the device (an override, a
 * native key or a method the player has), so a native television gets a remote
 * with no hand-made template, and a layout template is a customisation.
 */
import { BUILTIN_REMOTE_COMPONENTS } from './remote-builtin-components.js'
import type { RemoteLayoutPayload } from './remote-config.js'
import { insertComponent } from './remote-layout-ops.js'
import { customKeyOfRole } from './remote-roles.js'
import type { RemoteLayoutComponent } from './remote-components.js'

const DEFAULT_COLUMNS = 6
const MAX_ROWS = 24

/** Where each built-in component sits (component id, top-left cell), top to bottom. */
const PLACEMENT: readonly (readonly [string, number, number])[] = [
  ['core:power', 0, 0],
  ['core:dpad', 1, 0],
  ['core:rocker-volume-v', 1, 3],
  ['core:rocker-channel-v', 1, 4],
  ['core:back-home-menu', 4, 0],
  ['core:media-transport', 5, 0],
  ['core:keypad', 6, 0],
]

function trimmed(
  component: RemoteLayoutComponent,
  resolves: (role: string) => boolean,
): RemoteLayoutComponent | null {
  const buttons = component.buttons.filter((button) => resolves(button.role))
  return buttons.length === 0 ? null : { ...component, buttons }
}

/**
 * The layout the resolved roles give. `resolves` is the one resolver's answer
 * (not `absent`); `customLabels` names a custom button by its role. A custom
 * role that resolves gets a button of its own, in rows below the palette.
 */
export function deriveDefaultLayout(
  resolves: (role: string) => boolean,
  customRoles: readonly { readonly role: string; readonly label: string }[],
): RemoteLayoutPayload | null {
  let layout: RemoteLayoutPayload = { columns: DEFAULT_COLUMNS, rows: MAX_ROWS, buttons: [] }
  let usedRows = 0
  for (const [id, row, col] of PLACEMENT) {
    const component = BUILTIN_REMOTE_COMPONENTS.find((entry) => entry.id === id)
    const kept = component === undefined ? null : trimmed(component, resolves)
    if (kept === null) continue
    const placed = insertComponent(layout, kept, { row, col })
    if (!placed.ok) continue
    layout = placed.layout
    usedRows = Math.max(usedRows, row + kept.size.rows)
  }
  const customs = customRoles.filter(
    (entry) => customKeyOfRole(entry.role) !== null && resolves(entry.role),
  )
  customs.forEach((entry, index) => {
    const row = usedRows + Math.floor(index / DEFAULT_COLUMNS)
    if (row >= MAX_ROWS) return
    layout = {
      ...layout,
      buttons: [
        ...layout.buttons,
        {
          id: `custom-${index + 1}`,
          row,
          col: index % DEFAULT_COLUMNS,
          rowSpan: 1,
          colSpan: 1,
          role: entry.role,
          label: entry.label.slice(0, 40),
        },
      ],
    }
  })
  const rows = usedRows + Math.ceil(customs.length / DEFAULT_COLUMNS)
  if (layout.buttons.length === 0 || rows === 0) return null
  return { ...layout, rows: Math.min(rows, MAX_ROWS) }
}
