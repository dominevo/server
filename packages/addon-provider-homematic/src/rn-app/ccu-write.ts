/**
 * ccu-write — the decision every CCU write follows, pure: ask the operator first; a declined
 * confirmation sends nothing; an accepted one sends the action with `confirmed: true`; a failure is
 * reported, not swallowed. The hook in `ccu-api.ts` only supplies the confirm / notice / client.
 */
import type { z } from 'zod'
import { errorText } from './ccu-model.js'

export interface CcuWriteRequest<S extends z.ZodType> {
  readonly action: string
  /** The action input WITHOUT the confirmation flag; it is added after the operator agreed. */
  readonly input: Readonly<Record<string, unknown>>
  readonly schema: S
  readonly title: string
  readonly message: string
  readonly confirmLabel: string
  readonly destructive?: boolean
}

export interface ConfirmOptions {
  readonly title: string
  readonly message: string
  readonly confirmLabel: string
  readonly destructive: boolean
}

export interface WriteEnv {
  readonly confirm: (options: ConfirmOptions) => Promise<boolean>
  /** The raw answer; the request's schema parses it. */
  readonly call: (action: string, input: Readonly<Record<string, unknown>>) => Promise<unknown>
  readonly onFailure: (message: string) => void
}

/** Resolves with the answer, or `null` when declined or failed. */
export async function runConfirmedWrite<S extends z.ZodType>(
  env: WriteEnv,
  request: CcuWriteRequest<S>,
): Promise<z.infer<S> | null> {
  const agreed = await env.confirm({
    title: request.title,
    message: request.message,
    confirmLabel: request.confirmLabel,
    destructive: request.destructive ?? false,
  })
  if (!agreed) return null
  try {
    return request.schema.parse(
      await env.call(request.action, { ...request.input, confirmed: true }),
    )
  } catch (err) {
    env.onFailure(errorText(err))
    return null
  }
}

export interface CcuWriteStep {
  readonly action: string
  /** The action input WITHOUT the confirmation flag. */
  readonly input: Readonly<Record<string, unknown>>
  /** Validates the answer; one that does not parse fails the step. */
  readonly schema?: z.ZodType
}

export interface CcuWriteSequence {
  readonly steps: readonly CcuWriteStep[]
  readonly title: string
  readonly message: string
  readonly confirmLabel: string
}

/**
 * Several writes behind ONE confirmation (a dialog that names them all): in order, stopping at the
 * first failure, which is reported. Resolves with how many steps were done; 0 when declined.
 */
export async function runConfirmedSequence(
  env: WriteEnv,
  request: CcuWriteSequence,
): Promise<number> {
  const agreed = await env.confirm({
    title: request.title,
    message: request.message,
    confirmLabel: request.confirmLabel,
    destructive: false,
  })
  if (!agreed) return 0
  let done = 0
  for (const step of request.steps) {
    try {
      const answer = await env.call(step.action, { ...step.input, confirmed: true })
      if (step.schema !== undefined) step.schema.parse(answer)
      done += 1
    } catch (err) {
      env.onFailure(errorText(err))
      break
    }
  }
  return done
}
