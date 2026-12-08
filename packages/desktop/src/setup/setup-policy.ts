/**
 * Which shell-owned surfaces a product has (ADR-0402, planning#990).
 *
 * The VIEWER product has no setup window and no `Change hub…`: it always opens
 * the bundled viewer, whose own login page picks the hub (`browseHubs` /
 * `prepareHub`). Only the NODE product configures a role and a hub address in the
 * shell. Pure: `main.ts` supplies the product.
 */
import type { DesktopProduct } from '../product/desktop-product'

/** May the shell open its own setup window? */
export function setupWindowAvailable(product: DesktopProduct): boolean {
  return product === 'node'
}

export type RoleMenuAction = 'reload-ui' | 'open-logs' | 'restart-node' | 'setup'

/** The tray entries that depend on the role, in order. */
export function roleMenuActions(product: DesktopProduct, role: string): readonly RoleMenuAction[] {
  if (role === 'viewer') return ['reload-ui', 'open-logs']
  return setupWindowAvailable(product) ? ['restart-node', 'setup'] : ['restart-node']
}
