import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  collectPathConstants,
  extractRouteTable,
  findUndeclaredAdminPaths,
  isAdminCallerFile,
  isDeclared,
} from '../check-admin-paths-declared'

const ROOT = path.resolve(__dirname, '..', '..')

const APP_FIXTURE = `
const X = (
  <Routes>
    <Route path="/login" element={<L />} />
    <Route element={<Layout />}>
      <Route path="/devices" element={<D />} />
      <Route path="/devices/:deviceId" element={<DD />} />
      <Route path={EDITOR_ROUTE} element={<E />} />
      <Route path="/system/diagnostics" element={<G />} />
      <Route path="/system/settings" element={<S />} />
      <Route path="/system/nodes" element={<S />} />
      <Route path="/integrations" element={<S />} />
      <Route path="/live" element={<S />} />
      <Route path="/history" element={<S />} />
      <Route path="/automations" element={<S />} />
      <Route path="/addon/:pagePath" element={<S />} />
      <Route path="*" element={<NotFound />} />
    </Route>
  </Routes>
)`
const HOME_FIXTURE = `<><Route index element={<H />} /><Route path="/home" element={<H />} /></>`
const CONSTANTS = collectPathConstants([
  { rel: 'k.ts', content: "export const EDITOR_ROUTE = '/automations/editor/:id'" },
])
const ROUTES = extractRouteTable(
  [
    { rel: 'App.tsx', content: APP_FIXTURE },
    { rel: 'home-routes.tsx', content: HOME_FIXTURE },
  ],
  CONSTANTS,
)

const scan = (content: string) =>
  findUndeclaredAdminPaths([{ rel: 'x/src/x.ts', content }], ROUTES).map((f) => f.literal)

describe('the route table', () => {
  it('reads nested routes, constants, the index and ignores the catch-all', () => {
    expect([...ROUTES].sort()).toEqual(
      [
        '/',
        '/addon/:pagePath',
        '/automations',
        '/automations/editor/:id',
        '/devices',
        '/devices/:deviceId',
        '/history',
        '/home',
        '/integrations',
        '/live',
        '/login',
        '/system/diagnostics',
        '/system/nodes',
        '/system/settings',
      ].sort(),
    )
  })

  it('reads an optional segment as the address with it and without', () => {
    const routes = extractRouteTable(
      [{ rel: 'r.tsx', content: '<Route path="/dashboard/:id?/:pageId?" element={<D />} />' }],
      new Map(),
    )
    for (const one of ['/dashboard', '/dashboard/${id}', '/dashboard/${id}/${pageId}']) {
      expect(isDeclared(one, routes)).toBe(true)
    }
    expect(isDeclared('/dashboard/a/b/c', routes)).toBe(false)
  })

  it('knows the dashboards, whose routes are declared outside App.tsx', () => {
    const rel = 'packages/addon-admin-ui/src/dashboards/routes.tsx'
    expect(isAdminCallerFile(rel)).toBe(false)
    const content = readFileSync(path.join(ROOT, rel), 'utf8')
    const routes = extractRouteTable([{ rel, content }], new Map())
    expect(isDeclared('/dashboard', routes)).toBe(true)
    expect(isDeclared('/dashboards/${id}', routes)).toBe(true)
  })

  it('matches a :param segment against any segment and ignores the query', () => {
    expect(isDeclared('/devices/42?tab=stream', ROUTES)).toBe(true)
    expect(isDeclared('/devices/${id}/x', ROUTES)).toBe(false)
    expect(isDeclared('/system/diagnostics?tab=logs', ROUTES)).toBe(true)
  })

  it('reads the real admin UI: Home, a nested device route, a constant', () => {
    const read = (rel: string) => ({ rel, content: readFileSync(path.join(ROOT, rel), 'utf8') })
    const real = extractRouteTable(
      [
        read('packages/addon-admin-ui/src/App.tsx'),
        read('packages/addon-admin-ui/src/pages/home-routes.tsx'),
      ],
      new Map(),
    )
    expect(real.has('/home')).toBe(true)
    expect(real.has('/')).toBe(true)
    expect(real.has('/devices/:deviceId')).toBe(true)
    expect(real.has('/system/diagnostics')).toBe(true)
    expect(real.has('/system/logs')).toBe(false)
  })
})

describe('check-admin-paths-declared', () => {
  it('flags a fixture literal /system/logs', () => {
    expect(scan("const url = '/system/logs'")).toEqual(['/system/logs'])
    expect(scan('open `/system/logs?level=error` in the admin UI')).toEqual([
      '/system/logs?level=error',
    ])
  })

  it('flags a retired top-level address', () => {
    expect(scan("link('/archive')")).toEqual(['/archive'])
    expect(scan("link('/locations')")).toEqual(['/locations'])
    expect(scan("link('/retrain')")).toEqual(['/retrain'])
  })

  it('accepts declared addresses, with queries and dynamic segments', () => {
    expect(scan("'/system/diagnostics?tab=logs'")).toEqual([])
    expect(scan('`/devices/${deviceId}?tab=stream-broker`')).toEqual([])
    expect(scan('<base>/devices/<id>')).toEqual([])
    expect(scan("'/system/nodes?node=agent-a'")).toEqual([])
  })

  it('does not take a URL host path or a file path for an address', () => {
    expect(scan("fetch('https://example.com/system/logs')")).toEqual([])
    expect(scan("import x from './system/logs'")).toEqual([])
  })

  it('honours the marker on the line', () => {
    expect(scan("'/system/logs' // admin-path-ok: a vendor path")).toEqual([])
  })

  it('judges the admin UI as a caller, except its route tables and specs', () => {
    const lib = 'packages/addon-admin-ui/src/lib/settings-surface.ts'
    expect(isAdminCallerFile(lib)).toBe(true)
    expect(isAdminCallerFile('packages/addon-admin-ui/src/App.tsx')).toBe(false)
    expect(isAdminCallerFile('packages/addon-admin-ui/src/pages/home-routes.tsx')).toBe(false)
    expect(isAdminCallerFile('packages/addon-admin-ui/src/lib/__tests__/x.spec.ts')).toBe(false)
    // The address a dead settings link used: flagged once the file is judged.
    expect(scan("{ path: '/system/authentication' }")).toEqual(['/system/authentication'])
  })
})
