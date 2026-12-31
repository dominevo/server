/** A save the validation refused: the problems travel with the error. */
import type { CompositionProblem } from '@dominevo/types'

export class CompositionRefusedError extends Error {
  constructor(
    message: string,
    readonly problems: readonly CompositionProblem[],
  ) {
    super(message)
    this.name = 'CompositionRefusedError'
  }
}

/** Every problem is a source that does not bind its capability (yet). */
export function isSourceNotUpRefusal(problems: readonly CompositionProblem[]): boolean {
  return problems.length > 0 && problems.every((p) => p.code === 'source-capability-missing')
}
