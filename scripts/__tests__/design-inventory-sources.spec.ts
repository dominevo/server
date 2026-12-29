import { describe, expect, it } from 'vitest'
import { exposedFile, pagesIn, registeredIn, schemasIn } from '../design/inventory/addons.js'
import { unknownEntries } from '../design/inventory/assemble.js'
import { menuEntries } from '../design/inventory/menu.js'
import { ADMIN_ONLY, needs, readRoutes, SIGNED_IN } from '../design/inventory/routes.js'
import { unreached } from '../design/inventory/unreached.js'
import { projectOf, sourceOf } from './design-inventory-fixtures.js'

describe('routes', () => {
  const project = projectOf({
    'app.tsx': `const NEW = '/b/new'
      function A() { return <p /> }
      export function App() { return <Routes>
        <Route path="/login" element={<A />} />
        <Route element={<ProtectedRoute><Frame /></ProtectedRoute>}>
          <Route path="/a" element={<A />} />
          <Route path={NEW} element={<ProtectedRoute requireAdmin><PageRequiresCapability path="/b"><B /></PageRequiresCapability></ProtectedRoute>} />
          <Route path={made()} element={<B />} />
        </Route>
      </Routes> }`,
  })
  const app = project.lookup('app.tsx', 'App')
  const found = app === null ? null : readRoutes(project, app.node, { '/b': 'things' })

  it('finds each address with what it asks of the person and of the server', () => {
    expect(
      found?.routes.map(({ path, component, shownWhen }) => [path, component, shownWhen]),
    ).toEqual([
      ['/login', 'A', []],
      ['/a', 'A', [SIGNED_IN]],
      ['/b/new', 'B', [ADMIN_ONLY, needs('things')]],
    ])
  })

  it('gives the frame, and the address it cannot read', () => {
    expect(found?.frames).toHaveLength(1)
    expect(found?.unread).toHaveLength(1)
  })
})

describe('the menu', () => {
  it('has an entry for each address, with its group and its conditions', () => {
    const [entry] = menuEntries(
      [
        {
          labelKey: 'nav.cameras',
          fallback: 'Cams',
          items: [
            { labelKey: 'nav.library', fallback: 'Library', path: '/library', adminOnly: true },
          ],
        },
      ],
      { '/library': 'faces' },
      (key) => (key === 'nav.cameras' ? 'Cameras' : null),
    )
    expect(entry?.id).toBe('menu:/library')
    expect(entry?.name).toBe('Cameras > Library')
    expect(entry?.shownWhen?.[0]).toBe(ADMIN_ONLY)
    expect(entry?.shownWhen?.[1]).toContain('"faces"')
  })
})

describe('what addons bring', () => {
  const readRegistry = (table: string) =>
    registeredIn(
      projectOf({ 'registry.ts': `export const WIDGETS = ${table}` }),
      'registry.ts',
      'WIDGETS',
    )

  it('reads the pages of a manifest, and the file behind an exposed name', () => {
    const manifest = {
      dominevo: { addons: [{ id: 'one', pages: [{ path: '/addon/one', label: 'One' }] }] },
    }
    expect(pagesIn(manifest, 'p.json')).toEqual([
      { addon: 'one', path: '/addon/one', label: 'One', manifest: 'p.json' },
    ])
    expect(pagesIn({ name: 'none' }, 'p.json')).toEqual([])
    const build = sourceOf(`federation({ exposes: { './page': './src/page.tsx' } })`)
    expect(exposedFile(build, './page')).toBe('src/page.tsx')
  })

  it('reads the widgets of a registry', () => {
    const { registered, unread } = readRegistry(`{ 'x/one': One, two: { component: Two } }`)
    expect(registered.map(({ id, component }) => [id, component.getText()])).toEqual([
      ['x/one', 'One'],
      ['two', 'Two'],
    ])
    expect(unread).toEqual([])
  })

  it.each([
    ['a registry that is made by a call', `made({ one: One })`, []],
    ['a spread in a registry', `{ ...MORE, one: One }`, ['one']],
    ['a widget with a name made at run time', `{ [NAMES.two]: Two, one: One }`, ['one']],
    ['a widget without a component', `{ two: { sizes: [] }, one: One }`, ['one']],
  ])('keeps %s as found and not understood, and never drops it', (_, table, ids) => {
    const { registered, unread } = readRegistry(table)
    expect(registered.map(({ id }) => id)).toEqual(ids)
    const entries = unknownEntries(unread)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ kind: 'unknown', where: { file: 'registry.ts', line: 1 } })
  })

  it('says a registry that is not where it was', () => {
    const { registered, unread } = registeredIn(projectOf({}), 'registry.ts', 'WIDGETS')
    expect(registered).toEqual([])
    expect(unknownEntries(unread).map(({ id }) => id)).toEqual([
      'unknown:WIDGETS:a-list-of-widgets-that-cannot-be-read',
    ])
  })

  it('finds each kind of schema once, and not the mention of one', () => {
    const source = sourceOf(`interface A { getDeviceSettingsContribution(): void }
      class B { globalSettingsSchema() { return {} } getDeviceSettingsContribution() { return {} } }
      class C { globalSettingsSchema() { return {} } async nodeSettingsSchema() { return null } }
      const kind = { formSchema: () => made() }`)
    expect(
      schemasIn(source)
        .map(({ kind }) => kind)
        .toSorted(),
    ).toEqual(['addon', 'connection', 'device', 'node'])
  })
})

describe('components no page leads to', () => {
  it('says them, instead of leaving them out', () => {
    const project = projectOf({
      'seen.tsx': `export function Seen() { return <p /> }`,
      'lost.tsx': `export function Lost() { return <p /> }`,
      'model.tsx': `export const three = 3`,
    })
    const left = unreached(
      project,
      ['seen.tsx', 'lost.tsx', 'model.tsx'],
      (file) => file === 'seen.tsx',
    )
    expect(left.map(({ owner }) => owner)).toEqual(['Lost'])
  })
})
