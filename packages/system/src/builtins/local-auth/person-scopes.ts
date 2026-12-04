/**
 * What a stored person may carry as scope rows (D1130): nothing (an admin, or
 * a person with no grant yet) or exactly one grants row. Any other row is
 * refused — token rows are minted onto tokens, not onto users. There is no
 * conversion of an older grant set: the one-shot hub migration did it once.
 */
import { userError, type UserScope } from '@dominevo/types'

export function assertPersonScopes(scopes: readonly UserScope[]): void {
  if (scopes.length === 0) return
  const only = scopes[0]
  if (scopes.length === 1 && only !== undefined && only.type === 'grants') return
  throw userError(
    'auth.person-scopes-refused',
    undefined,
    'A person is an admin, with no scope rows, or holds exactly one grants row',
  )
}
