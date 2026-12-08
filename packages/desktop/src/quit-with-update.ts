import type { DesktopInstallUpdateResult } from '@dominevo/viewer-bridge'

/**
 * The node product quits through `app.exit(0)` once its child is stopped, which skips the updater's
 * install-on-quit (#1029): a downloaded update was never installed by quitting. After the child is
 * down, a downloaded update is handed to the install path that refuses a not-staged update
 * (`installUpdateIfStaged`, #615); only an outcome of `installing` waits for the updater to take the
 * app down, and that wait is bounded — the app exits regardless after {@link QUIT_INSTALL_GUARD_MS}.
 * Free of `electron`; `main.ts` supplies the effects.
 *
 * Shorter than the quit-abort guard's grace (`QUIT_ABORT_GRACE_MS`, armed at `before-quit`) minus the
 * child's stop time: this bound must exit first, or the abort guard would restart a node child that
 * this exit then kills.
 */
export const QUIT_INSTALL_GUARD_MS = 8_000

export interface QuitWithUpdateDeps {
  readonly updateDownloaded: () => boolean
  readonly install: () => DesktopInstallUpdateResult
  readonly exit: () => void
  readonly setTimer: (fn: () => void, ms: number) => void
  readonly log: (line: string) => void
}

export function quitWithUpdate(deps: QuitWithUpdateDeps): void {
  if (!deps.updateDownloaded()) {
    deps.exit()
    return
  }
  let result: DesktopInstallUpdateResult
  try {
    result = deps.install()
  } catch (err) {
    deps.log(
      `[quit] installing the downloaded update failed: ${err instanceof Error ? err.message : String(err)}`,
    )
    deps.exit()
    return
  }
  if (result.status !== 'installing') {
    deps.log(`[quit] downloaded update not installed on quit (${result.status}); exiting`)
    deps.exit()
    return
  }
  deps.log('[quit] installing the downloaded update on quit')
  deps.setTimer(() => {
    deps.log(
      `[quit] the updater did not take the app down within ${QUIT_INSTALL_GUARD_MS}ms; exiting`,
    )
    deps.exit()
  }, QUIT_INSTALL_GUARD_MS)
}
