/**
 * The commissioning flow of matter.js, instrumented: each step the device really
 * enters (attestation, network credentials, the CASE reconnect) is reported to the
 * progress channel the admin UI polls. The library offers no stage callback past PASE;
 * the flow class is its one extension point, so the steps are wrapped, not mimicked.
 */

import { ControllerCommissioningFlow } from '@matter/protocol'
import { phaseForCommissioningStep, type CommissionPhase } from './matter-commission-progress.js'

/** The two members of a matter.js commissioning step this module touches. */
interface StepLike<R> {
  readonly name: string
  stepLogic: () => Promise<R>
}

/** Wrap every step that names a phase so entering it reports that phase first. */
export function wrapStepsWithProgress<R>(
  steps: readonly StepLike<R>[],
  report: (phase: CommissionPhase) => void,
): void {
  for (const step of steps) {
    const phase = phaseForCommissioningStep(step.name)
    if (phase === null) continue
    const inner = step.stepLogic
    step.stepLogic = () => {
      report(phase)
      return inner.call(step)
    }
  }
}

/** A flow class (the shape `commissioningFlowImpl` takes) that reports its steps. */
export function progressReportingFlow(
  report: (phase: CommissionPhase) => void,
): typeof ControllerCommissioningFlow {
  return class ProgressReportingFlow extends ControllerCommissioningFlow {
    constructor(...args: ConstructorParameters<typeof ControllerCommissioningFlow>) {
      super(...args)
      wrapStepsWithProgress(this.commissioningSteps, report)
    }
  }
}
