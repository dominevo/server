import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppDeclarationSchema } from '@dominevo/types'
import { buildAdminApp } from '../../server/admin-app'
import { buildAdminNavManifest } from '../nav-data'
import { SYSTEM_PAGE_PATH } from '../system-page-url'
import { buildNavSections, navIconFor, type NavTranslate } from '../nav-items'

// A `t` that answers the way the real one does with the English bundle loaded.
const t: NavTranslate = (key: string, defaultValue?: string) => defaultValue ?? key

function iconName(component: ReturnType<typeof navIconFor>): string {
  const names = buildAdminNavManifest()
    .flatMap((s) => s.items)
    .map((i) => i.icon)
  const found = names.find((n) => navIconFor(n) === component)
  if (found === undefined) throw new Error('icon not in the manifest')
  return found
}

describe('Admin app declaration', () => {
  it('is adminOnly, valid against the cap schema, served at the hub root', () => {
    const app = buildAdminApp()
    expect(AppDeclarationSchema.safeParse(app).success).toBe(true)
    expect(app.id).toBe('admin')
    expect(app.adminOnly).toBe(true)
    expect(app.entry).toEqual({ kind: 'web', path: '/', auth: 'handoff' })
  })

  it('declares its settings as the System page, so the Shell gear opens it', () => {
    const app = buildAdminApp()
    expect(app.settings).toEqual({
      label: { key: 'apps.admin.settings', fallback: 'System' },
      path: SYSTEM_PAGE_PATH,
    })
  })
})

describe('Admin manifest sections (planning#959)', () => {
  it('groups the sidebar by what the operator manages, in tree order', () => {
    const sections = buildAdminNavManifest().map((section) => ({
      id: section.id,
      label: section.label === null ? null : section.label.fallback,
      paths: section.items.map((item) => item.path),
    }))
    expect(sections).toEqual([
      {
        id: 'top',
        label: null,
        paths: ['/home', '/dashboards', '/devices', '/automations', '/history'],
      },
      { id: 'cameras', label: 'Cameras', paths: ['/library', '/recordings', '/detection'] },
      {
        id: 'connections',
        label: 'Connections',
        paths: ['/integrations', '/notifications', '/calendars'],
      },
      {
        id: 'system',
        label: 'System',
        paths: [
          '/system/nodes',
          '/system/addons',
          '/system/ai',
          '/system/network',
          '/system/access',
          '/system/storage',
          '/system/settings',
          '/system/diagnostics',
        ],
      },
    ])
  })

  // planning#765: the page inside the admin layout; `/dashboard`, with the whole window, is the
  // Dashboard app of the shell.
  it.each([true, false])('offers the dashboards once, after Home (admin: %s)', (isAdmin) => {
    const [top] = buildNavSections({ t, isAdmin })
    expect(top?.items.slice(0, 2).map((item) => item.path)).toEqual(['/home', '/dashboards'])
    const listed = buildAdminNavManifest().flatMap((section) => section.items)
    const dashboards = listed.filter((item) => item.path.startsWith('/dashboard'))
    expect(dashboards.map((item) => item.path)).toEqual(['/dashboards'])
    expect(dashboards[0]?.adminOnly).toBeUndefined()
  })

  it('labels the renamed pages and keeps their old labels as keywords', () => {
    const items = buildNavSections({ t, isAdmin: true }).flatMap((s) => s.items)
    const byPath = (path: string) => items.find((item) => item.path === path)
    expect(byPath('/system/settings')?.keywords).toContain('Locations')
    expect(byPath('/recordings')?.label).toBe('Recordings')
    expect(byPath('/recordings')?.keywords).toContain('Archive')
    expect(byPath('/detection')?.label).toBe('Detection')
    expect(byPath('/detection')?.keywords).toContain('Pipeline')
    expect(byPath('/system/access')?.label).toBe('Users & access')
    expect(byPath('/system/access')?.keywords).toContain('Identity')
    expect(byPath('/system/storage')?.label).toBe('Storage & backup')
    expect(byPath('/system/storage')?.keywords).toContain('Data')
  })

  it('asks for the capability behind the pages at their new addresses', () => {
    const required = buildAdminNavManifest()
      .flatMap((s) => s.items)
      .filter((item) => item.requiresCapability !== undefined)
      .map((item) => [item.path, item.requiresCapability])
    expect(required).toEqual([
      ['/history', 'device-history'],
      ['/detection', 'pipeline-orchestrator'],
      ['/system/ai', 'llm'],
    ])
  })
})

describe('Admin manifest parity with buildNavSections', () => {
  it('equals the sidebar an embedded admin sees (every section, item, label, icon, path, flag)', () => {
    const sidebar = buildNavSections({ t, isAdmin: true, embeddedByViewer: true })
    const projected = sidebar.map((section) => ({
      id: section.key,
      label: section.label,
      items: section.items.map((item) => ({
        id: item.path,
        label: item.label,
        icon: iconName(item.icon),
        path: item.path,
        adminOnly: item.adminOnly === true,
        keywords: item.keywords ?? null,
        requiresCapability: item.requiresCapability ?? null,
      })),
    }))
    const manifest = buildAdminNavManifest().map((section) => ({
      id: section.id,
      label: section.label === null ? null : section.label.fallback,
      items: section.items.map((item) => ({
        id: item.id,
        label: item.label.fallback,
        icon: item.icon,
        path: item.path,
        adminOnly: item.adminOnly === true,
        keywords: item.keywords ?? null,
        requiresCapability: item.requiresCapability ?? null,
      })),
    }))
    expect(manifest).toEqual(projected)
  })

  it('keeps for a non-admin exactly the items the sidebar shows them', () => {
    const sidebar = buildNavSections({ t, isAdmin: false, embeddedByViewer: true })
    const visible = buildAdminNavManifest().map((section) =>
      section.items.filter((item) => item.adminOnly !== true).map((item) => item.path),
    )
    expect(visible).toEqual(sidebar.map((section) => section.items.map((item) => item.path)))
  })
})

describe('admin app icon', () => {
  it('is an image the package really ships', () => {
    const { icon } = buildAdminApp()
    expect(icon.kind).toBe('image')
    if (icon.kind !== 'image') return
    expect(existsSync(resolve(__dirname, '../../../', icon.asset))).toBe(true)
  })
})
