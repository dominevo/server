/**
 * Every hand-written core route has a tier (planning#857). The real app router
 * is built and its procedures are listed: a route that is neither a cap method
 * (`METHOD_ACCESS_MAP`), nor public, nor in `CORE_ROUTE_TIERS` is refused by the
 * matcher — and this spec fails so the author pins it on purpose.
 */
import { authorize, CORE_ROUTE_TIERS, METHOD_ACCESS_MAP } from '@dominevo/server/system'
import { describe, expect, it } from 'vitest'
import { buildAppRouter, type RouterServices } from '../trpc.router.js'

/** Routes anyone may call: `publicProcedure`, never reaching the matcher. */
const PUBLIC_CORE_ROUTES: ReadonlySet<string> = new Set<string>([
  'auth.login',
  'auth.loginVerifyTotp',
  'auth.loginBeginPasskey',
  'auth.loginVerifyPasskey',
  'auth.passkeyLoginBegin',
  'auth.passkeyLoginFinish',
  'auth.exchangeSession',
  'auth.redeemHandoffCode',
  'auth.refreshSession',
  'auth.cliLoginBegin',
  'auth.cliLoginPoll',
  'auth.completeEnrollment',
  'auth.getDeviceChallenge',
  'auth.loginWithDeviceCertificate',
  'auth.renewDeviceCertificate',
  'auth.revokeOwnDeviceCertificate',
  'auth.listLoginMethods',
  'auth.getServerName',
  'auth.getHubAddresses',
  'auth.onboardingStatus',
  'auth.createFirstAdmin',
  'auth.signInApprovalInfo',
  'auth.startSignInApproval',
  'auth.pollSignInApproval',
])

/** Documented test boundary: the builders only store the services, never call them at build time. */
function inertServices(): RouterServices {
  const inert: unknown = new Proxy(function inertTarget() {}, {
    get: (_t, prop) => (prop === 'then' || typeof prop === 'symbol' ? undefined : inert),
    apply: () => inert,
  })
  const services: unknown = new Proxy(
    {},
    { get: (_t, prop) => (prop === 'configService' ? { get: () => 'x' } : inert) },
  )
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- see above
  return services as RouterServices
}

function procedurePaths(): readonly string[] {
  const router = buildAppRouter(inertServices())
  return Object.keys(router._def.procedures)
}

describe('core route tiers', () => {
  it('pins every route that is neither a cap method nor public', () => {
    const unlisted = procedurePaths().filter(
      (p) => !(p in METHOD_ACCESS_MAP) && !CORE_ROUTE_TIERS.has(p) && !PUBLIC_CORE_ROUTES.has(p),
    )
    expect(unlisted).toEqual([])
  })

  it('names no route that no longer exists', () => {
    const real = new Set(procedurePaths())
    expect([...CORE_ROUTE_TIERS.keys()].filter((p) => !real.has(p))).toEqual([])
  })

  it('mounts every procedure under a namespace', () => {
    expect(procedurePaths().filter((p) => !p.includes('.'))).toEqual([])
  })

  it('refuses a viewer on a core route nobody pinned, serves a pinned authenticated one', () => {
    const viewer = [{ type: 'grants' as const, items: [{ kind: 'all-devices' as const }] }]
    const can = (path: string): boolean =>
      authorize(
        { subjectId: 'bob', scopes: viewer, isAdmin: false, interactive: true },
        { kind: 'procedure', path, input: undefined },
      ).ok
    expect(can('madeUp.route')).toBe(false)
    expect(can('auth.me')).toBe(true)
    expect(can('auth.listSessions')).toBe(false)
  })
})
