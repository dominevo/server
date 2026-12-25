/**
 * The ONE registry of the Customize table's collection sections: which device type gets which
 * section, the one show rule, and the header Add every section carries.
 */
import { DeviceType } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'
import {
  COLLECTIONS,
  type CollectionId,
  collectionIdsFor,
  collectionOf,
  collectionOfHeader,
  shownLines,
} from '../collection-sections'
import { SectionHeaderActions } from '../SectionHeaderActions'

/**
 * What the three hand-written table variants gave each class of device before the registry,
 * plus "Controls" (D1251), which every device gets and an event source shows.
 */
const SECTIONS: readonly (readonly [DeviceType, readonly CollectionId[]])[] = [
  [DeviceType.Camera, ['actions', 'devices', 'triggers', 'controls', 'providers', 'usedBy']],
  [DeviceType.Switch, ['cameras', 'triggers', 'controls', 'providers', 'usedBy']],
  [DeviceType.Container, ['triggers', 'controls', 'providers', 'usedBy']],
]

describe('the sections each device type gets', () => {
  for (const [type, sections] of SECTIONS) {
    it(`${type} gets exactly its sections, in table order`, () => {
      expect(collectionIdsFor({ type })).toEqual(sections)
    })
  }
  it('only the providers section is advanced (collapsed by default)', () => {
    expect(COLLECTIONS.filter((c) => c.advanced).map((c) => c.id)).toEqual(['providers'])
  })
  it('every header kind maps back to its collection', () => {
    for (const c of COLLECTIONS) expect(collectionOfHeader(c.headerKind)?.id).toBe(c.id)
    expect(collectionOfHeader('row')).toBeNull()
  })
})

describe('the show rule', () => {
  const triggers = collectionOf('triggers')
  const header = { kind: 'triggerSection' }
  const empty = { kind: 'triggerEmpty' }
  const parts = { header, empty }
  it('hides a section with nothing to list and nothing to add', () => {
    expect(shownLines(triggers, [header, empty], false, parts)).toEqual([])
    expect(shownLines(triggers, [], false, parts)).toEqual([])
  })
  it('shows an empty section that can add: header and "None"', () => {
    expect(shownLines(triggers, [], true, parts)).toEqual([header, empty])
    expect(shownLines(triggers, [header, empty], true, parts)).toEqual([header, empty])
  })
  it('shows a section with entries, pending or notice lines, can add or not', () => {
    const entry = { kind: 'triggerEntry' }
    const pending = { kind: 'triggerPending' }
    expect(shownLines(triggers, [header, entry], false, parts)).toEqual([header, entry])
    expect(shownLines(triggers, [header, pending], false, parts)).toEqual([header, pending])
  })
  it('a kind without an empty line shows only its header when it can add', () => {
    const providers = collectionOf('providers')
    const only = { header: { kind: 'providerSection' }, empty: null }
    expect(shownLines(providers, [], true, only)).toEqual([{ kind: 'providerSection' }])
    expect(shownLines(providers, [], false, only)).toEqual([])
  })
})

describe('the header Add', () => {
  it('is the same button for every collection, empty or not, and runs the kind opener', () => {
    for (const c of COLLECTIONS) {
      const open = vi.fn()
      const { unmount } = render(
        <SectionHeaderActions collection={c} add={{ open, disabled: false }} />,
      )
      fireEvent.click(screen.getByTestId(c.addTestId))
      expect(open).toHaveBeenCalledTimes(1)
      unmount()
    }
  })
  it('shows nothing when the section cannot take an entry now', () => {
    render(<SectionHeaderActions collection={collectionOf('cameras')} add={null} />)
    expect(screen.queryByTestId('linked-camera-section-add')).toBeNull()
  })
  it('a disabled Add stays visible and inert', () => {
    const open = vi.fn()
    render(
      <SectionHeaderActions collection={collectionOf('actions')} add={{ open, disabled: true }} />,
    )
    fireEvent.click(screen.getByTestId('linked-action-section-add'))
    expect(open).not.toHaveBeenCalled()
  })
})
