/** The dashboards as an app of the shell: what the released viewer reads, and who is offered it. */
import { AppDeclarationSchema, dashboardsCapability, parseSameOriginNext } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildApps } from '../../server/apps'
import { buildDashboardsApp } from '../../server/dashboards-app'

describe('the dashboards app', () => {
  it('is a web page with the whole window that signs in with the session cookie', () => {
    const app = buildDashboardsApp()
    expect(AppDeclarationSchema.safeParse(app).success).toBe(true)
    // `handoff` would leave a WebView on the admin root: only `session-cookie` opens another path.
    expect(app.entry).toEqual({ kind: 'web', path: '/dashboard', auth: 'session-cookie' })
    // The viewer names the path as the `next` of the sign-in; a refused one would open the admin root.
    expect(parseSameOriginNext('/dashboard')).toBe('/dashboard')
    expect(app.reach).toEqual({ kind: 'hub' })
    expect(app.nav).toEqual([])
  })

  it('is offered with the feature the hub asks for, to people who are no administrators too', () => {
    const app = buildDashboardsApp()
    const [feature] = dashboardsCapability.features
    expect(app.adminOnly).toBe(false)
    expect(app.requiresFeature).toBe(dashboardsCapability.role.feature)
    // The feature is granted only while the app it names is installed.
    expect(app.id).toBe(feature.app)
  })

  it('is offered beside the Admin app', () => {
    expect(buildApps([], null).map((app) => app.id)).toEqual(['admin', 'dashboards'])
  })
})
