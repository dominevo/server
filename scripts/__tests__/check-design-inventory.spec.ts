import { describe, expect, it } from 'vitest'
import { inventoryFindings } from '../check-design-inventory.js'
import {
  type Checklist,
  type Group,
  parseChecklist,
  placesOf,
  withNew,
} from '../design/inventory/checklist.js'
import { conditionInWords, exportPages, inPlainWords } from '../design/inventory/export.js'
import type { InventoryEntry } from '../design/inventory/model.js'

const entry = (id: string, more: Partial<InventoryEntry> = {}): InventoryEntry => ({
  id,
  kind: 'page',
  area: 'home',
  parent: null,
  name: id,
  can: `Open ${id}`,
  where: { file: 'a.tsx', line: 1 },
  ...more,
})
const HOME = entry('page:/home')
const SAVE = entry('page:/home::action:a.save', { kind: 'action', parent: HOME.id })
const WINDOW = entry('dialog:home.edit', { kind: 'dialog', parent: HOME.id })
const RENAME = entry('dialog:home.edit::action:a.rename', { kind: 'action', parent: WINDOW.id })
const LOOSE = entry('form:provider-x:connection', { kind: 'form' })
const DEVICES = entry('page:/devices', { area: 'devices' })

const todo = (...entries: string[]): Group => ({ to: 'todo', entries })
const design = (...entries: string[]): Group => ({ to: 'design', entries })
const check = (
  groups: readonly unknown[],
  found: readonly InventoryEntry[],
  strict: readonly string[] = [],
) => inventoryFindings(found, parseChecklist({ strict, groups }))

describe('the design inventory guard', () => {
  it('has nothing to say when each page, tab and window has a line', () => {
    const found = [HOME, SAVE, WINDOW, RENAME]
    const quiet = { failures: [], notes: [] }
    expect(check([todo(HOME.id, WINDOW.id)], found)).toEqual(quiet)
    expect(check([design(HOME.id, WINDOW.id)], found, ['home'])).toEqual(quiet)
  })

  it('fails on a todo line in a strict area: nobody has decided', () => {
    const groups = [todo(HOME.id, SAVE.id, LOOSE.id, DEVICES.id), design(WINDOW.id)]
    const found = [HOME, SAVE, WINDOW, LOOSE, DEVICES]
    expect(check(groups, found).failures).toEqual([])
    expect(check(groups, found, ['home'])).toEqual({
      failures: [HOME, SAVE, LOOSE].map(
        ({ id }) => `still "todo", nobody has decided: ${id} ("${id}")`,
      ),
      notes: [],
    })
  })

  it('fails on a new window in a strict area, and only reports it elsewhere', () => {
    const said = [`new, without a destination: ${WINDOW.id} ("${WINDOW.id}")`]
    const groups = [{ to: 'done', entries: [HOME.id, DEVICES.id] }]
    const found = [HOME, WINDOW, DEVICES]
    expect(check(groups, found)).toEqual({ failures: [], notes: said })
    expect(check(groups, found, ['devices'])).toEqual({ failures: [], notes: said })
    expect(check(groups, found, ['home'])).toEqual({ failures: said, notes: [] })
  })

  it('never asks a line of a detail that is in a page, tab or window', () => {
    expect(check([design(HOME.id)], [HOME, SAVE], ['home']).failures).toEqual([])
  })

  it('counts the details that are in none, and names them in a strict area', () => {
    expect(check([todo(HOME.id)], [HOME, LOOSE]).notes).toEqual([
      '1 details are in no page, tab or window, and have no line of their own',
    ])
    const { failures, notes } = check([design(HOME.id)], [HOME, LOOSE], ['home'])
    expect(failures).toEqual([
      `in no page, tab or window, and without a destination: ${LOOSE.id} ("${LOOSE.id}")`,
    ])
    expect(notes).toEqual([])
    expect(check([design(HOME.id, LOOSE.id)], [HOME, LOOSE], ['home']).failures).toEqual([])
  })

  it('fails on two lines for one thing in a strict area, and only reports them elsewhere', () => {
    const groups = [design(HOME.id), { to: 'done', entries: [HOME.id] }]
    const said = [`on two lines: ${HOME.id}`]
    expect(check(groups, [HOME])).toEqual({ failures: [], notes: said })
    expect(check(groups, [HOME], ['home'])).toEqual({ failures: said, notes: [] })
  })

  it('reports a line for something that is gone', () => {
    expect(check([design(HOME.id), todo('page:/old')], [HOME], ['home'])).toEqual({
      failures: [],
      notes: ['a line for something that is gone: page:/old'],
    })
  })

  it('fails when it cannot know which areas are strict', () => {
    expect(inventoryFindings([HOME], parseChecklist({ groups: [] })).failures).toHaveLength(1)
    expect(check([design(HOME.id)], [HOME], ['hoem']).failures).toEqual([
      '"strict" names an area there is not: hoem',
    ])
  })

  it.each([
    ['merged without a place', { to: 'merged' }, 'place'],
    ['merged into a blank place', { to: 'merged', place: ' ' }, 'place'],
    ['dropped without a reason', { to: 'dropped', approved: '2026-01-02' }, 'reason'],
    ['dropped without approval', { to: 'dropped', reason: 'no use' }, 'approved'],
    ['a pull request without a number', { to: 'pr' }, 'number'],
    ['a destination nobody knows', { to: 'later' }, 'to'],
  ])('does not take %s: the page counts as without a destination', (_, group, word) => {
    const groups = [{ ...group, entries: [HOME.id] }]
    const [problem] = check(groups, [HOME]).notes
    expect(problem).toContain(word)
    expect(problem).toContain('group 1')
    expect(check(groups, [HOME], ['home']).failures).toHaveLength(1)
  })

  it('takes the whole of merged and dropped', () => {
    const dropped = { to: 'dropped', reason: 'no use', approved: '2026-01-02' }
    const groups = [
      { to: 'merged', place: 'Home, top', entries: [HOME.id] },
      { ...dropped, entries: [WINDOW.id] },
    ]
    expect(check(groups, [HOME, WINDOW], ['home'])).toEqual({ failures: [], notes: [] })
  })
})

describe('the destinations', () => {
  const all = [HOME, SAVE, WINDOW, RENAME, LOOSE]
  const placed = (groups: readonly Group[]) => {
    const placeOf = placesOf({ strict: [], groups }, all)
    return (one: InventoryEntry) => placeOf(one)?.to ?? null
  }

  it('gives a detail the destination of what it is in, unless it has its own', () => {
    const where = placed([
      { to: 'done', entries: [HOME.id] },
      { to: 'design', entries: [WINDOW.id] },
    ])
    expect(where(SAVE)).toBe('done')
    expect(where(RENAME)).toBe('design')
    const own = placed([
      { to: 'done', entries: [HOME.id] },
      { to: 'merged', place: 'Settings', entries: [SAVE.id] },
    ])
    expect(own(SAVE)).toBe('merged')
    expect(own(HOME)).toBe('done')
  })

  it('never gives a window, or what is in it, the destination of its page', () => {
    const where = placed([{ to: 'done', entries: [HOME.id] }])
    expect(where(WINDOW)).toBeNull()
    expect(where(RENAME)).toBeNull()
    expect(where(LOOSE)).toBeNull()
  })

  it('starts with one open group for each area, and is stable after that', () => {
    const first = withNew({ strict: [], groups: [] }, [...all, DEVICES])
    expect(first.groups).toEqual([
      { to: 'todo', note: 'Home', entries: [HOME.id, WINDOW.id] },
      { to: 'todo', note: 'Devices', entries: [DEVICES.id] },
    ])
    expect(withNew(first, [...all, DEVICES])).toEqual(first)
  })

  it('opens a line for what is new, closes the open ones of what is gone, and keeps what is decided', () => {
    const before: Checklist = {
      strict: ['home'],
      groups: [
        { to: 'todo', note: 'Home', entries: ['page:/old', HOME.id] },
        { to: 'done', entries: ['page:/older'] },
      ],
    }
    expect(withNew(before, all)).toEqual({
      strict: ['home'],
      groups: [
        { to: 'todo', note: 'Home', entries: [HOME.id, WINDOW.id] },
        { to: 'done', entries: ['page:/older'] },
      ],
    })
  })
})

describe('the pages to read', () => {
  const pages = exportPages(
    [HOME, { ...SAVE, name: 'Save', destructive: 'asks', question: 'Sure?' }],
    {
      strict: [],
      groups: [
        { to: 'todo', entries: [HOME.id] },
        { to: 'merged', place: 'Settings', entries: [SAVE.id] },
      ],
    },
  )

  it('has a page for each area and one that leads to them', () => {
    expect(pages.map(({ file }) => file)).toEqual(['index.md', 'home.md'])
    expect(pages[0]?.text).toContain('[Home](home.md): 2 things, 1 settled')
  })

  it('has a box for each entry, ticked when it is settled, and no code', () => {
    const text = pages[1]?.text ?? ''
    expect(text).toContain('- [ ] **page:/home**')
    expect(text).toContain('- [x] **Save**')
    expect(text).toContain('goes into: Settings')
    expect(text).toContain('(asks first: "Sure?")')
    expect(text).not.toContain('a.tsx')
  })

  it('leaves the notes for developers out of what a person can do', () => {
    expect(inPlainWords('Disable a device (writes enabled=false (always) to its config).')).toBe(
      'Disable a device.',
    )
    expect(inPlainWords('Pin a camera to a device — a SOFT L1 affinity')).toBe(
      'Pin a camera to a device.',
    )
  })

  it('says a condition in words, and never as code', () => {
    expect(conditionInWords(['adminOnly', '!hasActions'])).toBe(
      'when the person is an administrator, in some cases only',
    )
  })
})
