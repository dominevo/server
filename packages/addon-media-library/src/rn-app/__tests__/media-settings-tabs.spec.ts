// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent } from '@testing-library/react'
import { MEDIA_LIBRARY_CLUSTER_SCHEMA } from '../../settings.js'
import { MediaSettingsScreen } from '../MediaSettingsScreen.js'
import { LIBRARY_SECTIONS, SERVICES_SECTIONS } from '../media-settings-tabs.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

const HUB = {
  'auth.me': { id: 'u1', username: 'nora' },
  'mediaLibrary.getAgeLimit': { maxAge: 12, showUnrated: false },
  'mediaLibrary.listAgeLimits': { people: [], unrated: { movies: 0, series: 0 } },
}
const PLAYBACK = 'Play the next episode automatically'
type View = ReturnType<typeof mountScreen>
const asAdmin = (hub = {}): View =>
  mountScreen(createElement(MediaSettingsScreen), { ...HUB, ...hub }, (host) => {
    host.isAdmin = true
  })
const open = (view: View, name: string): void =>
  void fireEvent.click(view.getByRole('tab', { name }))
const shown = (element: HTMLElement): boolean => {
  for (let node: HTMLElement | null = element; node !== null; node = node.parentElement)
    if (node.style.display === 'none') return false
  return true
}
const formOf = (view: View, sections: readonly string[]): HTMLElement | undefined =>
  view
    .queryAllByTestId('settings-schema-form')
    .find((form) => form.getAttribute('data-sections') === sections.join(','))

// The kit here is a viewer without the notification rules; `media-notifications-ui.spec` has one with them.
describe('the tabs of the Media settings on a viewer that cannot draw the notifications', () => {
  it('every section of the settings form is in exactly one tab', () => {
    const served = MEDIA_LIBRARY_CLUSTER_SCHEMA.sections.map((section) => section.id)
    expect([...LIBRARY_SECTIONS, ...SERVICES_SECTIONS].sort()).toEqual([...served].sort())
  })

  it('an administrator has four, and opens on their own settings', () => {
    let asked = 0
    const view = asAdmin({ 'mediaLibrary.listAgeLimits': () => (asked += 1) })
    expect(view.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'You',
      'Library',
      'Services',
      'People',
    ])
    expect(shown(view.getByText(PLAYBACK))).toBe(true)
    expect(view.queryByTestId('settings-schema-form')).toBeNull()
    expect(asked).toBe(0)
  })

  it('anybody else has their own settings and no tabs', async () => {
    const view = mountScreen(createElement(MediaSettingsScreen), HUB)
    await view.findByText('Your age limit')
    expect(view.getByText(PLAYBACK)).toBeTruthy()
    expect(view.getByText('Subtitle look')).toBeTruthy()
    expect(view.queryAllByRole('tab')).toEqual([])
    expect(view.queryByTestId('settings-schema-form')).toBeNull()
  })

  it('Library and Services each show their own sections, and nothing of the others', () => {
    const view = asAdmin()
    open(view, 'Library')
    const library = formOf(view, LIBRARY_SECTIONS)
    expect(library !== undefined && shown(library)).toBe(true)
    expect(shown(view.getByText(PLAYBACK))).toBe(false)
    open(view, 'Services')
    const services = formOf(view, SERVICES_SECTIONS)
    expect(services !== undefined && shown(services)).toBe(true)
    expect(library !== undefined && shown(library)).toBe(false)
  })

  it('People has the age limits and the blocked items', async () => {
    const view = asAdmin()
    open(view, 'People')
    expect(shown(await view.findByText('Maximum age per person'))).toBe(true)
    expect(shown(view.getByText('Blocked items'))).toBe(true)
  })

  it('a change that was not saved is still in its tab when the person comes back', () => {
    const view = asAdmin()
    open(view, 'Library')
    const typed = (): HTMLElement => view.getByLabelText(`draft ${LIBRARY_SECTIONS.join(',')}`)
    fireEvent.change(typed(), { target: { value: '/media/tv' } })
    open(view, 'Services')
    open(view, 'You')
    open(view, 'Library')
    expect(Reflect.get(typed(), 'value')).toBe('/media/tv')
    expect(shown(typed())).toBe(true)
  })

  it('a person who is no longer an administrator is back on their own settings', () => {
    const view = asAdmin()
    open(view, 'Services')
    fakeHost.isAdmin = false
    view.again()
    expect(shown(view.getByText(PLAYBACK))).toBe(true)
    expect(view.queryByTestId('settings-schema-form')).toBeNull()
  })
})

describe('the page of the online subtitles’ account', () => {
  it('has that section alone: no tabs, none of the other settings', () => {
    const view = mountScreen(
      createElement(MediaSettingsScreen, { section: 'subtitles' }),
      HUB,
      (host) => {
        host.isAdmin = true
      },
    )
    expect(formOf(view, ['subtitles'])).toBeDefined()
    expect(view.queryAllByRole('tab')).toEqual([])
    expect(view.queryByText(PLAYBACK)).toBeNull()
  })
})
