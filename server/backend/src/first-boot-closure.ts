/**
 * First-boot closure step (planning#999).
 *
 * A fresh install boots the server closure BAKED into the image (the seed),
 * which can be many releases behind the contract on npm. The boot installer
 * judges every addon against the RUNNING server's version, so an old seed held
 * `admin-ui`, `pipeline-orchestrator` and `post-analysis` as
 * `no-compatible-version` — silently, and the UI that would have said so was
 * one of them. A fresh node must never start on an old server version.
 *
 * So, BEFORE `ensureRequiredPackages`, on a FRESH node, the node asks the SAME
 * closure-update mechanism `applyServerUpdate` uses (`RootUpdateService`) to
 * stage the registry release and restarts into it; the starter swaps it in on
 * the way up and the addons then install against the release.
 *
 * THE BOUND. This is FIRST BOOT only, never "any addon is missing":
 *  - **Fresh** = no bootstrap addon installed AND no active server-root (the node
 *    still runs the baked seed). Observed from disk; nothing is declared.
 *  - A fresh node writes a persisted `pending` state. The step runs only while it
 *    is pending, so a first boot that was offline retries on the next boot (a
 *    boot-time check, no timer, D3). It is cleared on success, on `already
 *    current`, and when the attempt marker below stops a second try.
 *  - A node that is NOT fresh and has no pending state — pinned, rolled back, one
 *    addon deleted — never takes this path, whatever the auto-update setting says.
 *
 * THE LOOP GUARD (D6). The closure that was staged may be refused or never
 * load, leaving the node on the seed with addons still missing. Before
 * restarting, the target version is persisted as `attemptedTarget`; a later boot
 * that resolves the SAME target skips the step with one warning — the previous
 * attempt did not take — instead of downloading and restarting forever.
 *
 * NOT gated by the auto-update setting: that governs LATER updates of a node
 * that is already running. A fresh node has nothing to protect by staying on
 * the seed.
 */

export interface ClosureUpdateResult {
  readonly accepted: boolean
  readonly outcome?: string | undefined
  readonly targetVersion: string | null
  readonly message: string
  readonly reason?: string | null | undefined
  readonly error?: string | null | undefined
}

export interface ClosureCheckResult {
  readonly latestVersion: string | null
  readonly runningVersion: string | null
  readonly updateAvailable: boolean
  readonly error: string | null
}

/** The slice of `RootUpdateService` this step uses. */
export interface ClosureUpdater {
  checkServerUpdate(): Promise<ClosureCheckResult>
  applyServerUpdate(input: { readonly version?: string }): Promise<ClosureUpdateResult>
}

/** What survives a restart. */
export interface FirstBootClosureState {
  /** A fresh node's closure step has not finished yet. */
  readonly pending: boolean
  /** The last version this step staged and restarted into. Never cleared. */
  readonly attemptedTarget: string | null
}

export interface FirstBootClosureStore {
  read(): FirstBootClosureState
  write(state: FirstBootClosureState): void
}

export type FirstBootClosureLevel = 'info' | 'warn'

export interface FirstBootClosureInput {
  /** No bootstrap addon installed and no active server-root: this node has never booted past the seed. */
  readonly fresh: boolean
  /** Bootstrap packages with no copy under the addon root right now (for the log line). */
  readonly missingRequired: readonly string[]
  readonly store: FirstBootClosureStore
  readonly updater: ClosureUpdater
  /** Restart this process into the staged closure. */
  readonly restart: () => void
  readonly log: (level: FirstBootClosureLevel, line: string) => void
}

/** `restarting`: the closure is staged and the process is on its way out — do not install addons now. */
export type FirstBootClosureVerdict = 'restarting' | 'continue'

export async function ensureFirstBootClosure(
  input: FirstBootClosureInput,
): Promise<FirstBootClosureVerdict> {
  const { fresh, missingRequired, store, updater, restart, log } = input
  let state = store.read()
  if (!state.pending) {
    if (!fresh) return 'continue'
    state = { ...state, pending: true }
    store.write(state)
  }
  const held = missingRequired.join(', ') || '(none)'
  const done = (): void => store.write({ ...state, pending: false })
  const retryNote = `Still missing: ${held}. The closure step is retried on the next boot.`

  let check: ClosureCheckResult
  try {
    check = await updater.checkServerUpdate()
  } catch (err) {
    log(
      'warn',
      `first boot: could not check the release (${err instanceof Error ? err.message : String(err)}); installing what fits the seed. ${retryNote}`,
    )
    return 'continue'
  }
  if (check.error !== null || check.latestVersion === null) {
    log(
      'warn',
      `first boot: server closure NOT brought to the release (registry unreachable: ${check.error ?? 'no version returned'}); installing what fits the seed. ${retryNote}`,
    )
    return 'continue'
  }
  if (!check.updateAvailable) {
    log('info', `first boot: the server closure is already the release (${check.latestVersion})`)
    done()
    return 'continue'
  }
  if (state.attemptedTarget === check.latestVersion) {
    log(
      'warn',
      `first boot: the previous attempt to move the server closure to ${check.latestVersion} did not take (still on ${check.runningVersion ?? 'the seed'}); NOT staging it again — installing what fits the seed. Still missing: ${held}.`,
    )
    done()
    return 'continue'
  }

  let result: ClosureUpdateResult
  try {
    result = await updater.applyServerUpdate({ version: check.latestVersion })
  } catch (err) {
    log(
      'warn',
      `first boot: could not stage the server closure ${check.latestVersion} (${err instanceof Error ? err.message : String(err)}); installing what fits the seed. ${retryNote}`,
    )
    return 'continue'
  }
  if (result.accepted && result.outcome === 'staged') {
    // Persisted BEFORE the restart: if the swap never lands, the next boot sees it.
    store.write({ pending: true, attemptedTarget: check.latestVersion })
    log(
      'info',
      `first boot: server closure ${check.latestVersion} staged ahead of the addons (${held} not installed yet) — restarting into it`,
    )
    restart()
    return 'restarting'
  }
  if (result.outcome === 'already-current') {
    done()
    return 'continue'
  }
  log(
    'warn',
    `first boot: server closure NOT brought to the release (${
      result.reason ?? result.outcome ?? 'refused'
    }: ${result.error ?? result.message}); installing what fits the seed. ${retryNote}`,
  )
  return 'continue'
}
