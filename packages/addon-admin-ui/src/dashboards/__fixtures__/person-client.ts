/**
 * The hub as a person who is not an administrator reaches it, for the specs: a method such a person
 * may not call, or one the spec gave no answer for, is refused and written down in `refused`.
 */
import { METHOD_ACCESS_MAP } from '@dominevo/types'

export type HubAnswer = (input: unknown, options?: unknown) => unknown

export interface PersonClient {
  readonly client: unknown
  /** Empty at the end of every spec. */
  readonly refused: readonly string[]
}

export const forbidden = (): Error =>
  Object.assign(new Error('not for this person'), { data: { code: 'FORBIDDEN' } })

/** `answers` by the path of the method: `deviceTiles.run`. */
export function personClient(answers: Readonly<Record<string, HubAnswer>>): PersonClient {
  const refused: string[] = []
  const at = (path: readonly string[]): unknown =>
    new Proxy(() => undefined, {
      get: (_target, part) => (typeof part === 'string' ? at([...path, part]) : undefined),
      apply: (_target, _self, [input, options]: readonly unknown[]) => {
        const method = path.slice(0, -1).join('.')
        // A method the map does not know is one of the hub itself, for administrators.
        const role = METHOD_ACCESS_MAP[method]?.role ?? 'admin'
        const answer = answers[method]
        if (role !== 'admin' && answer) return answer(input, options)
        refused.push(role === 'admin' ? `administrators only: ${method}` : `no answer: ${method}`)
        return Promise.reject(forbidden())
      },
    })
  return { client: at([]), refused }
}
