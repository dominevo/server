/**
 * A person's session (D1130) is decided by its grants row alone. Grant rows (`device`, `category`, `capability`, `addon`) are the
 * vocabulary of tokens and account links; they never reach the matcher for a
 * person. A person with no grants row keeps only the session extras (addon
 * routes, own preferences) and is refused every labelled method.
 */
import { capabilityScopesOf, grantItemsOf, type CredentialScope } from '@dominevo/types'

/** A session extra a person keeps. `'*'` is not one: only an admin session carries it. */
function isSessionExtra(scope: CredentialScope): boolean {
  return (
    scope !== '*' &&
    (scope.type === 'share-view' ||
      scope.type === 'addon-routes' ||
      scope.type === 'preferences-self')
  )
}

/** Drop every grant row but the grants row, if the set holds one. */
export function personSessionScopes(
  scopes: readonly CredentialScope[],
): readonly CredentialScope[] {
  const items = grantItemsOf(capabilityScopesOf(scopes))
  const extras = scopes.filter(isSessionExtra)
  return items === null ? extras : [{ type: 'grants', items: [...items] }, ...extras]
}
