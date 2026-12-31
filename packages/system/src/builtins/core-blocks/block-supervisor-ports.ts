/** What the block supervisor is given: the process plane, the compiler and the stored blocks. */

/** The runner lifecycle states `$process.list` reports. `stopping`/`stopped`
 *  are transient states of a runner on its way out and are treated as absent. */
export type BlockRunnerState =
  | 'starting'
  | 'running'
  | 'stopping'
  | 'stopped'
  | 'crashed'
  | 'failed'
  | 'refused'

export interface BlockRunnerSnapshot {
  /** The runner id — equal to the generated addon id for a block runner. */
  readonly name: string
  readonly state: BlockRunnerState
}

/**
 * The process plane, narrowed to the three things a block needs.
 *
 * Injected rather than reached for, so the decision logic above is testable
 * without a broker — and so the day a block runs on an agent, only this
 * implementation changes.
 */
export interface BlockProcessHost {
  list(): Promise<readonly BlockRunnerSnapshot[]>
  spawn(input: { runnerId: string; addonId: string; addonDir: string }): Promise<void>
  stop(runnerId: string): Promise<void>
}

export interface BlockCompileOutcome {
  readonly ok: boolean
  readonly error?: string
  readonly js?: string
}

export interface BlockCompileSource {
  readonly code: string
  readonly files?: Readonly<Record<string, string>>
  readonly entry?: string
}
