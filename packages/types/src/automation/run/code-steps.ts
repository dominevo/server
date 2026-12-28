import type { BodyEnv } from '../step-bodies.js'
import type { StepScope } from '../step-runner.js'

/** What the text of a "Run code" step sees, beside the `ctx` of its own block. */
export interface AutomationCodeStepInput {
  /** The run's variable bag: a step reads and writes it for the steps after it. */
  readonly vars: Record<string, unknown>
  readonly scope: StepScope
  readonly env: BodyEnv
  /** Ends early when the run is restarted or stopped. */
  readonly sleep: (ms: number) => Promise<void>
}

/** One "Run code" step, compiled in the automation's own block. */
export type AutomationCodeStep = (input: AutomationCodeStepInput) => Promise<void>

/** The code steps of a recipe, by the path of the step (`actions.2.branches.0.steps.1`). */
export type AutomationCodeSteps = Readonly<Record<string, AutomationCodeStep>>
