/**
 * The 503 body a UI route answers while nothing is served (planning#999).
 *
 * "Admin UI is starting" was the whole message — also when the admin UI will
 * NEVER start because the boot installer held it back (its `requires.server`
 * is newer than this server). The alert that would have said so is shown by
 * the admin UI itself. This names the held packages and the reason on the page
 * that is the only thing an operator can reach.
 */
import type { HeldInstall } from '@dominevo/server/system'

export const ADMIN_UI_PACKAGE = '@dominevo/addon-admin-ui'

export interface UiUnavailableBody {
  readonly error: string
  readonly held?: readonly {
    readonly packageName: string
    readonly wanted: string
    readonly code: string
    readonly reason: string
  }[]
}

export function adminUiUnavailableBody(held: readonly HeldInstall[]): UiUnavailableBody {
  if (held.length === 0) return { error: 'Admin UI is starting' }
  const rows = held.map((h) => ({
    packageName: h.packageName,
    wanted: h.spec,
    code: h.code,
    reason: h.reason,
  }))
  const adminHeld = held.find((h) => h.packageName === ADMIN_UI_PACKAGE)
  const names = held.map((h) => h.packageName).join(', ')
  return {
    error:
      adminHeld !== undefined
        ? `Admin UI is not installed: ${ADMIN_UI_PACKAGE}@${adminHeld.spec} was held at boot (${adminHeld.code}): ${adminHeld.reason}. Held packages: ${names}.`
        : `Admin UI is starting. Packages held at boot: ${names}.`,
    held: rows,
  }
}
