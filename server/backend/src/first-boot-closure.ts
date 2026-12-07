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
 * So, BEFORE `ensureRequiredPackages`, while any required addon is still not
 * installed, the node asks the SAME closure-update mechanism `applyServerUpdate`
 * uses (`RootUpdateService`) to stage the registry release, and restarts into
 * it; the starter swaps it in on the way up and the addons then install against
 * the release. "Not installed" is the one trigger for both cases the operator
 * named: a fresh data dir (everything missing) and a node whose last boot held
 * packages (those are still missing) — a boot-time check only, no timer and no
 * retry loop (D3).
 *
 * NOT gated by the auto-update setting: that governs LATER updates of a node
 * that is already running. A node with nothing installed has nothing to
 * protect by staying on the seed.
 *
 * Offline or any refusal: the boot continues exactly as before (install what
 * fits the seed) and says so; the next boot asks again while packages are held.
 */

export interface ClosureUpdateResult {
  readonly accepted: boolean
  readonly outcome?: string | undefined
  readonly targetVersion: string | null
  readonly message: string
  readonly reason?: string | null | undefined
  readonly error?: string | null | undefined
}

/** The slice of `RootUpdateService` this step uses. */
export interface ClosureUpdater {
  applyServerUpdate(input: Record<string, never>): Promise<ClosureUpdateResult>
}

export type FirstBootClosureLevel = 'info' | 'warn'

export interface FirstBootClosureInput {
  /** Bootstrap packages with no copy under the addon root right now. */
  readonly missingRequired: readonly string[]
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
  const { missingRequired, updater, restart, log } = input
  if (missingRequired.length === 0) return 'continue'
  const held = missingRequired.join(', ')
  let result: ClosureUpdateResult
  try {
    result = await updater.applyServerUpdate({})
  } catch (err) {
    log(
      'warn',
      `first boot: could not bring the server closure to the release (${
        err instanceof Error ? err.message : String(err)
      }); installing what fits the seed. Still missing: ${held}. The closure step is retried on the next boot while they are missing.`,
    )
    return 'continue'
  }
  if (result.accepted && result.outcome === 'staged') {
    log(
      'info',
      `first boot: server closure ${result.targetVersion ?? '(release)'} staged ahead of the addons (${held} not installed yet) — restarting into it`,
    )
    restart()
    return 'restarting'
  }
  if (result.outcome === 'already-current') {
    log('info', 'first boot: the server closure is already the release')
    return 'continue'
  }
  log(
    'warn',
    `first boot: server closure NOT brought to the release (${
      result.reason ?? result.outcome ?? 'refused'
    }: ${result.error ?? result.message}); installing what fits the seed. Still missing: ${held}. The closure step is retried on the next boot while they are missing.`,
  )
  return 'continue'
}
