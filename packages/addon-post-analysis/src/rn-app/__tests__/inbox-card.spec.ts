import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/viewer-kit', async () => ({
  Icon: (await import('./host-stubs/kit-icon.js')).Icon,
  FilterChip: () => null,
  ActionSheet: () => null,
  ErrorState: () => null,
  SheetIconButton: () => null,
  SegmentedControl: () => null,
  TextField: () => null,
  SaveDiscardBar: () => null,
  Button: () => null,
  SwatchGrid: () => null,
  useKitBottomInset: () => 0,
  kitScrollBottomPadding: () => 0,
  MediaViewer: () => null,
  useKitFrameActive: () => true,
  useKitTheme: () => ({ colors: {} }),
  useKitLanguage: () => ({ preference: 'it', resolved: 'it' }),
  useCapClient: () => ({}),
  useHubUrl: () => (path: string) => path,
  useAuthHeaders: () => () => undefined,
}))

import { InboxCard } from '../InboxCard.js'
import type { InboxItemProps } from '../InboxCardParts.js'
import { InboxRow } from '../InboxRow.js'
import { InboxMoment } from '../InboxMoment.js'
import type { InboxEntry } from '../inbox-schemas.js'

const ENTRY: InboxEntry = { id: 'e1', at: 1, title: 'Titolo', body: 'Testo', kind: 'device-event' }
const item = (entry: Partial<InboxEntry>, over: Partial<InboxItemProps>): InboxItemProps => ({
  entry: { ...ENTRY, ...entry },
  time: '10:00',
  selecting: false,
  selected: false,
  groupLook: null,
  actions: [],
  onPress: () => undefined,
  onLongPress: () => undefined,
  onMenu: () => undefined,
  ...over,
})
type Draw = (entry: Partial<InboxEntry>, over?: Partial<InboxItemProps>) => string
const card: Draw = (entry, over = {}) =>
  renderToStaticMarkup(
    React.createElement(InboxCard, {
      ...item(entry, over),
      source: 'Ingresso',
      picked: undefined,
      onPick: () => undefined,
      playing: false,
      onPlay: () => undefined,
    }),
  )
const row: Draw = (entry, over = {}) =>
  renderToStaticMarkup(
    React.createElement(InboxRow, { ...item(entry, over), first: true, last: true }),
  )
const moment: Draw = (entry, over = {}) =>
  renderToStaticMarkup(
    React.createElement(InboxMoment, {
      ...item(entry, over),
      source: null,
      first: true,
      last: true,
    }),
  )
const views = [
  ['expanded', card],
  ['compact', row],
  ['timeline', moment],
] as const

describe.each(views)('one notification in the %s view', (_view, draw) => {
  it('says that its words are missing, for the eye and for a screen reader', () => {
    const html = draw({ title: '', body: '' })
    expect(html).toContain('>Testo non disponibile<')
    expect(html).toContain('aria-label="Testo non disponibile"')
  })
  it('draws the one part it has, and no empty line for the other', () => {
    expect(draw({ title: '' })).toContain('>Testo<')
    expect(draw({ title: '' })).not.toMatch(/non disponibile|<span><\/span>/)
    expect(draw({ body: '' })).not.toMatch(/non disponibile|<span><\/span>/)
  })
  it('marks the unread for the eye and for a screen reader, and not one that is read or unknown', () => {
    const unread = draw({ read: false })
    expect(unread).toContain('data-testid="nc-inbox-unread"')
    expect(unread).toContain('aria-label="Da leggere. Titolo"')
    expect(draw({ read: true })).not.toContain('nc-inbox-unread')
    expect(draw({})).not.toContain('nc-inbox-unread')
  })
  it('draws a body without its marks', () => {
    const html = draw({ body: 'Una **persona** al cancello' })
    expect(html).toContain('>Una persona al cancello<')
    expect(html).not.toContain('**')
  })
  it('says that it is critical', () => {
    expect(draw({ critical: true })).toMatch(/>Critica<|aria-label="Critica"/)
    expect(draw({})).not.toContain('Critica')
  })
  it('gives up the menu and the face for the select mark while the list is choosing', () => {
    expect(draw({})).toContain('data-icon="ellipsis"')
    const choosing = draw({}, { selecting: true, selected: true })
    expect(choosing).not.toContain('data-icon="ellipsis"')
    expect(choosing).not.toContain('data-icon="bell"')
    expect(choosing).toContain('data-icon="check"')
  })

  const group = { id: 'g1', name: 'Casa' }
  it('wears the face of its group', () => {
    const imageId = 'art_AAAAAAAAAAAAAAAAAAAAAA'
    const html = draw({ group }, { groupLook: { glyph: 'door', color: null, imageId } })
    expect(html).toContain(`src="/addon/artifacts/a/${imageId}"`)
  })
  it('keeps the neutral glyph while that look is not known, and a bell without a group', () => {
    expect(draw({ group })).toContain('data-icon="users"')
    expect(draw({})).toContain('data-icon="bell"')
  })
})

describe('where an expanded card says it comes from', () => {
  it('names the group and the camera, or the camera alone', () => {
    expect(card({ group: { id: 'g1', name: 'Casa' } })).toContain('>Casa · Ingresso<')
    expect(card({})).toContain('>Ingresso<')
  })
})

describe('one moment of the timeline', () => {
  const thumbnail = 'artifact:art_AAAAAAAAAAAAAAAAAAAAAA'
  it('says the time beside the card, and the title under the picture without the body', () => {
    const html = moment({ thumbnail })
    expect(html).toContain('data-testid="nc-moment-picture"')
    expect(html).toContain('>10:00<')
    expect(html).toContain('>Titolo<')
    expect(html).not.toContain('>Testo<')
  })
  it('stays short without a picture: the title, the body, and where it came from', () => {
    const html = moment({ group: { id: 'g1', name: 'Casa' } })
    expect(html).not.toContain('nc-moment-picture')
    expect(html).toContain('>Titolo<')
    expect(html).toContain('>Testo<')
    expect(html).toContain('>Casa<')
  })
  it('names the camera or the rule when no group sent it', () => {
    expect(moment({}, {})).not.toContain('>null<')
    const html = renderToStaticMarkup(
      React.createElement(InboxMoment, {
        ...item({}, {}),
        source: 'Ingresso',
        first: true,
        last: true,
      }),
    )
    expect(html).toContain('>Ingresso<')
  })
})
