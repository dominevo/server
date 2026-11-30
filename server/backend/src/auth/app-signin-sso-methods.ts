/**
 * The OIDC providers the hub-served app sign-in page offers (D1114): the
 * enabled `login-method` contributions of kind `redirect` that declare an app
 * start path (the same `app: { kind: 'browser', startPath }` D858 has the
 * native viewer read from `auth.listLoginMethods`). Disabled addons and
 * contributions without an app path are left out.
 */
import type { CapabilityRegistry } from '@dominevo/server/system'
import type { ILoginMethodProvider } from '@dominevo/types'
import type { AppSignInSsoMethod } from './app-signin-page.js'
import { isAuthAddonDisabled } from './auth-provider-gate.js'

export async function listAppSsoMethods(
  registry: CapabilityRegistry,
): Promise<readonly AppSignInSsoMethod[]> {
  const out: AppSignInSsoMethod[] = []
  const seen = new Set<string>()
  for (const [addonId, provider] of registry.getCollectionEntries<ILoginMethodProvider>(
    'login-method',
  )) {
    if (isAuthAddonDisabled(registry, addonId)) continue
    let contributions: Awaited<ReturnType<ILoginMethodProvider['getLoginMethods']>>
    try {
      contributions = await provider.getLoginMethods()
    } catch {
      continue
    }
    for (const method of contributions) {
      if (method.kind !== 'redirect' || seen.has(method.id)) continue
      if (method.stage !== 'primary' || method.app?.kind !== 'browser') continue
      seen.add(method.id)
      out.push({ id: method.id, label: method.label, startPath: method.app.startPath })
    }
  }
  return out
}
