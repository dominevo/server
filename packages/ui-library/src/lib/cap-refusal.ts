/**
 * A cap method answers a command it will not carry out with a typed refusal, not an
 * error: `{ accepted: false, reason, message }` (power source) or
 * `{ status: 'refused', reason, detail }` (fan control, presets). The call resolves, so
 * a surface that only watches for a thrown error reads the refusal as success.
 * One structural check reads both, for every cap, with no per-cap branch.
 */

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * The line to show the operator when `answer` is a refusal, `null` when it is not one
 * (an accepted answer, a void answer, anything else). A refusal that carries no text
 * of its own falls back to its reason code, so it is never silent.
 */
export function capRefusalMessage(answer: unknown): string | null {
  if (!isRecord(answer)) return null
  const refused = answer['accepted'] === false || answer['status'] === 'refused'
  if (!refused) return null
  return (
    textOf(answer['message']) ?? textOf(answer['detail']) ?? textOf(answer['reason']) ?? 'refused'
  )
}
