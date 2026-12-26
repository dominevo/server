/**
 * The door check of the storage engine (planning#1626): what a caller sent is parsed with the
 * capability's own schema before anything reads it.
 *
 * The router of the public API parses its inputs, but a call from an addon or from another node
 * reaches the provider without passing there. The parsed value is what goes on: a key the schema
 * does not name stays behind. The error names the field and the rule, never the value.
 */
import type { IScopedLogger } from '@dominevo/types'
import type { z } from 'zod'
import { RefusalLog } from '../../kernel/refusal-log.js'

/** The most of a schema complaint an error or a log line repeats. */
const SHOWN_ISSUE_CHARS = 200

export class InvalidStoreInputError extends Error {
  readonly code = 'invalid-input'
  constructor(
    readonly op: string,
    readonly issue: string,
  ) {
    super(`invalid-input: ${op}: ${issue}`)
    this.name = 'InvalidStoreInputError'
  }
}

function describeIssue(error: z.ZodError): string {
  const first = error.issues[0]
  if (first === undefined) return 'the input does not match the capability'
  const at = first.path.map(String).join('.')
  return `${at === '' ? 'input' : at}: ${first.message}`.slice(0, SHOWN_ISSUE_CHARS)
}

export class StoreInputDoor {
  private readonly refusals = new RefusalLog()

  constructor(
    private readonly capability: string,
    private readonly logger: IScopedLogger | null,
  ) {}

  parse<S extends z.ZodType>(op: string, schema: S, input: unknown): z.output<S> {
    const parsed = schema.safeParse(input)
    if (parsed.success) return parsed.data
    const failure = new InvalidStoreInputError(op, describeIssue(parsed.error))
    const held = this.refusals.take(this.capability, `${op} ${failure.issue}`)
    if (held !== null) {
      this.logger?.warn(`${this.capability}: refused an input that does not match the capability`, {
        meta: { op, issue: failure.issue, heldBack: held },
      })
    }
    throw failure
  }
}
