import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/viewer-kit', async () => ({
  Icon: (await import('./host-stubs/kit-icon.js')).Icon,
  useKitTheme: () => ({ colors: {} }),
  useKitLanguage: () => ({ preference: 'it', resolved: 'it' }),
  useCapClient: () => ({}),
  useHubUrl: () => (path: string) => path,
  useAuthHeaders: () => () => undefined,
}))

import { InboxCard, type InboxCardProps } from '../InboxCard.js'
import type { InboxEntry } from '../inbox-schemas.js'

const ENTRY: InboxEntry = { id: 'e1', at: 1, title: 'Titolo', body: 'Testo', kind: 'device-event' }
const draw = (entry: Partial<InboxEntry>, over: Partial<InboxCardProps> = {}): string =>
  renderToStaticMarkup(
    React.createElement(InboxCard, {
      entry: { ...ENTRY, ...entry },
      expanded: true,
      source: 'S',
      time: '10:00',
      selecting: false,
      selected: false,
      groupLook: null,
      onPress: () => undefined,
      onLongPress: () => undefined,
      onMenu: () => undefined,
      ...over,
    }),
  )

describe('a card whose words are missing', () => {
  it('says so in neutral words, for the eye and for a screen reader', () => {
    const html = draw({ title: '', body: '' })
    expect(html).toContain('>Testo non disponibile<')
    expect(html).toContain('aria-label="Testo non disponibile"')
  })
  it('draws the one part it has, and no empty line for the other', () => {
    expect(draw({ title: '' })).toContain('>Testo<')
    expect(draw({ title: '' })).not.toMatch(/non disponibile|<span><\/span>/)
    expect(draw({ body: '' })).not.toMatch(/non disponibile|<span><\/span>/)
  })
})

describe('the group of a card', () => {
  const group = { id: 'g1', name: 'Casa' }
  it('wears its face', () => {
    const imageId = 'art_AAAAAAAAAAAAAAAAAAAAAA'
    const html = draw({ group }, { groupLook: { glyph: 'door', color: null, imageId } })
    expect(html).toContain(`src="/addon/artifacts/a/${imageId}"`)
  })
  it('keeps the neutral glyph while its look is not known', () => {
    expect(draw({ group })).toContain('data-icon="users"')
  })
})
