/**
 * nc-write — the decision every notification write follows, pure: ask the operator first; a declined
 * confirmation sends nothing; an accepted one sends the action; a failure is
 * reported, not swallowed. The hook in `nc-api.ts` only supplies the confirm / notice / client.
 */
import type { z } from 'zod'

export interface NcWriteRequest<S extends z.ZodType> {
  readonly action: string
  /** The action input; sent only after the person agreed. */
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
  request: NcWriteRequest<S>,
): Promise<z.infer<S> | null> {
  const agreed = await env.confirm({
    title: request.title,
    message: request.message,
    confirmLabel: request.confirmLabel,
    destructive: request.destructive ?? false,
  })
  if (!agreed) return null
  try {
    return request.schema.parse(await env.call(request.action, request.input))
  } catch (err) {
    env.onFailure(err instanceof Error ? err.message : String(err))
    return null
  }
}
