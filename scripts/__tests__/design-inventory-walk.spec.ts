import { describe, expect, it } from 'vitest'
import { readPage } from './design-inventory-fixtures.js'

/** The library is not in the fixtures: its components are "declared nowhere", which is not under test. */
const ids = (entries: ReadonlyMap<string, unknown>): readonly string[] =>
  [...entries.keys()].filter((id) => !id.startsWith('unknown:')).toSorted()

describe('what a page asks the API', () => {
  it('finds a mutation behind a button, in a component of another file, with the words of the button', () => {
    const entries = readPage({
      'page.tsx': `import { Bar } from './bar'\nexport function Page() { return <Bar /> }`,
      'bar.tsx': `export function Bar() {
        const save = trpc.things.save.useMutation()
        return <Button onClick={() => save.mutate({})}>Save it</Button>
      }`,
    })
    const action = entries.get('page:/things::action:things.save')
    expect(action?.name).toBe('Save it (Things)')
    expect(action?.where.file).toBe('bar.tsx')
    expect(action?.destructive).toBeUndefined()
  })

  it('tells a question before the action, no question before a removal, and no removal', () => {
    const page = (press: string) =>
      readPage({
        'page.tsx': `export function Page() {
          const ask = useConfirm()
          const gone = trpc.things.remove.useMutation()
          return <Button onClick={async () => { ${press} }}>Remove</Button>
        }`,
      }).get('page:/things::action:things.remove')
    const asked = page(`if (await ask({ title: 'Sure?' })) gone.mutate({})`)
    expect(asked?.destructive).toBe('asks')
    expect(asked?.question).toBe('Sure?')
    expect(page(`gone.mutate({})`)?.destructive).toBe('no-question')
  })

  it('reads the generated hooks by their short name', () => {
    const entries = readPage(
      {
        'page.tsx': `import { useThingsList } from './hooks'
          export function Page() { useThingsList(); return <p /> }`,
        'hooks.ts': `export const useThingsList = trpc.things.list.useQuery`,
      },
      { aliases: new Map([['useThingsList', { method: 'things.list', changes: false }]]) },
    )
    expect(entries.get('page:/things::data:things')?.api).toEqual(['things.list'])
  })

  it('keeps a request it cannot read as found and not understood, with the line', () => {
    const entries = readPage({
      'page.tsx': `export function Page() {\n  const load = (url) => fetch(url)\n  return <Button onClick={load}>Go</Button>\n}`,
    })
    const [unknown] = [...entries.values()].filter(({ kind }) => kind === 'unknown')
    expect(unknown?.where).toEqual({ file: 'page.tsx', line: 2 })
  })
})

describe('tabs', () => {
  const strip = (tabs: string, body: string) =>
    `export function Page() {
      const [tab, setTab] = useState('a')
      const remove = trpc.things.remove.useMutation()
      return <><AdminTabs tabs={${tabs}} value={tab} />${body}</>
    }`

  it('puts what a tab shows on the tab and not on the page', () => {
    const entries = readPage({
      'page.tsx': strip(
        `[{ id: 'a', label: 'One' }, { id: 'b', label: 'Two' }]`,
        `{tab === 'b' && <ConfirmActionButton label="Remove" onConfirm={() => remove.mutate({})} />}`,
      ),
    })
    expect(entries.get('tab:/things#b')?.name).toBe('Two')
    expect(entries.has('tab:/things#b::action:things.remove')).toBe(true)
    expect(entries.has('page:/things::action:things.remove')).toBe(false)
  })

  it('says when a tab is shown', () => {
    const entries = readPage({
      'page.tsx': strip(
        `[{ id: 'a', label: 'One', adminOnly: true }, ...(isBig ? [{ id: 'b', label: 'Two' }] : [])]`,
        '',
      ),
    })
    expect(entries.get('tab:/things#a')?.shownWhen).toEqual(['adminOnly'])
    expect(entries.get('tab:/things#b')?.shownWhen).toEqual(['isBig'])
  })

  it('finds a strip drawn by hand, its ids from a constant of a package that is read', () => {
    const entries = readPage(
      {
        'page.tsx': `import { LOGS } from '@x/types'
          const LIST = [{ id: LOGS, labelKey: 'logs' }]
          export function Page() {
            return <>{LIST.map((one) => <button aria-pressed={activeTab === one.id} />)}{draw()}</>
          }
          function draw() { switch (activeTab) { case LOGS: return <LogStream /> } }`,
        'types.ts': `export const LOGS = 'logs'`,
      },
      { packages: { '@x/types': 'types.ts' }, texts: { logs: 'Log lines' } },
    )
    expect(entries.get('tab:/things#logs')?.name).toBe('Log lines')
  })

  it('takes a list of things with a chosen one for a list, not for tabs', () => {
    const entries = readPage({
      'page.tsx': `const LIST = [{ id: 'x', label: 'X' }]
        export function Page() { return <>{LIST.map((one) => <button aria-pressed={selectedId === one.id} />)}</> }`,
    })
    expect(ids(entries).filter((id) => id.startsWith('tab:'))).toEqual([])
  })

  it('keeps tabs made at run time as not understood', () => {
    const entries = readPage({
      'page.tsx': `export function Page() { return <>{load().map((one) => <button aria-pressed={activeTab === one.id} />)}</> }`,
    })
    expect([...entries.values()].some(({ name }) => name.includes('tabs made at run time'))).toBe(
      true,
    )
  })
})

describe('dialogs', () => {
  const dialog = `<Dialog open={open}><DialogTitle>{t('things.new')}</DialogTitle><Input label="Name" /></Dialog>`
  const texts = { things: { new: 'New thing' } }

  it('is one entry with the words of its title, and says which other places open it', () => {
    const entries = readPage(
      {
        'page.tsx': `import { NewThing } from './new'
          export function Page() { return <><NewThing /><AdminTabs tabs={[{ id: 'a', label: 'A' }]} />{tab === 'a' && <NewThing />}</> }`,
        'new.tsx': `export function NewThing() { return ${dialog} }`,
      },
      { texts },
    )
    const entry = entries.get('dialog:things.new')
    expect(entry?.name).toBe('New thing')
    expect(entry?.parent).toBe('page:/things')
    expect(entry?.alsoIn).toEqual(['tab:/things#a'])
    expect(entries.get('dialog:things.new::form')?.fields).toEqual(['Name'])
  })

  it('keeps its id when its component is renamed and moved', () => {
    const at = (file: string, name: string) =>
      readPage(
        {
          'page.tsx': `import { ${name} } from './${file}'\nexport function Page() { return <${name} /> }`,
          [`${file}.tsx`]: `export function ${name}() {
            const save = trpc.things.save.useMutation()
            return <><Button onClick={() => save.mutate({})}>Save</Button>${dialog}</>
          }`,
        },
        { texts },
      )
    expect(ids(at('deep/other', 'Renamed'))).toEqual(ids(at('new', 'NewThing')))
  })
})

describe('what a page is made of', () => {
  it('names its sections, its values, its columns, its filters and its links', () => {
    const entries = readPage(
      {
        'page.tsx': `const PARTS = [{ titleKey: 'nodes', Body: Nodes, link: { to: '/n', labelKey: 'see' } }]
          function Nodes() { return <NodeFact label="Uptime" value={1} /> }
          export function Page() {
            const columns = [{ key: 'a', header: 'Last seen' }]
            const groups = [{ id: 'type', label: 'Type', facets: [] }]
            return <><SectionCard title="Alerts" /><DataTable columns={columns} groups={groups} searchLabel="Find a thing" />
              {PARTS.map((one) => <one.Body />)}</>
          }`,
      },
      { texts: { nodes: 'Nodes', see: 'View nodes' } },
    )
    const page = entries.get('page:/things')
    expect([...(page?.sections ?? [])].toSorted()).toEqual(['Alerts', 'Nodes'])
    expect(page?.shows).toEqual(['Uptime'])
    expect(page?.columns).toEqual(['Last seen'])
    expect(page?.controls).toEqual(['View nodes'])
    expect([...(entries.get('page:/things::form')?.fields ?? [])].toSorted()).toEqual([
      'Find a thing',
      'Type',
    ])
  })

  it('names the columns a function makes, and the button a table is only given the words of', () => {
    const page = readPage({
      'page.tsx': `export function Page() {
        const extra = extraColumns({ size: t('size', 'Capacity') })
        return <InstancesTable addLabel={t('add', 'Add location')} extraColumns={extra} />
      }`,
    }).get('page:/things')
    expect(page?.columns).toEqual(['Capacity'])
    expect(page?.controls).toEqual(['Add location'])
  })

  it('has one entry for the source of a settings form, not one for each field', () => {
    const entries = readPage({
      'page.tsx': `export function Page() {
        const schema = trpc.things.settingsSchema.useQuery()
        return <ConfigFormBuilder schema={schema.data} />
      }`,
    })
    const forms = [...entries.values()].filter(
      ({ kind, area }) => kind === 'form' && area !== 'shared',
    )
    expect(forms.map(({ id }) => id)).toEqual(['page:/things::schema-form:things.settingsSchema'])
  })
})
