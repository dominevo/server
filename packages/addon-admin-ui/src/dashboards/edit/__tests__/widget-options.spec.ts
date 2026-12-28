import type { DashboardWidget } from '@dominevo/types/client'
import { expect, it } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { lookDraftOf, withLook } from '../widget-options'

const LAMP = widget('tilelamp', 'device-tile', [101])
/** From a newer hub: what this page does not know is not its to drop. */
const NEWER = { look: { glow: true }, tap: { soft: true } }
const DRESSED: DashboardWidget = {
  ...LAMP,
  look: { title: 'hidden', icon: 'flower', accent: 'success', ...NEWER.look },
  tap: { kind: 'page', pageId: 'pagebeds', ...NEWER.tap },
  visible: { screens: ['phone'] },
}

it('stores nothing for a widget left as it was made', () => {
  expect(withLook(LAMP, lookDraftOf(LAMP))).toEqual({
    look: undefined,
    tap: undefined,
    visible: undefined,
  })
})

it('gives back what was stored, unknown keys included, when nothing was changed', () => {
  const { look, tap, visible } = DRESSED
  expect(withLook(DRESSED, lookDraftOf(DRESSED))).toEqual({ look, tap, visible })
})

it('keeps a style, also one from a newer version, whatever else of the look is changed', () => {
  for (const style of ['control', 'hologram']) {
    const styled: DashboardWidget = { ...LAMP, look: { style, icon: 'flower' } }
    const draft = lookDraftOf(styled)
    expect(withLook(styled, draft).look).toEqual({ style, icon: 'flower' })
    expect(withLook(styled, { ...draft, icon: null }).look).toEqual({ style })
  }
})

it('takes off each option that is put back to its default, and only that', () => {
  const plain = { titleHidden: false, icon: null, accent: 'auto', tap: 'usual' } as const
  expect(withLook(DRESSED, { ...lookDraftOf(DRESSED), ...plain })).toEqual({
    look: { glow: true },
    tap: undefined,
    visible: DRESSED.visible,
  })
})

it('stores the page only of a tap that opens one', () => {
  const draft = lookDraftOf(DRESSED)
  expect(withLook(DRESSED, { ...draft, tap: 'none' }).tap).toEqual({ kind: 'none' })
  expect(withLook(LAMP, { ...draft, tap: 'page', pageId: 'pagehall' }).tap).toEqual({
    kind: 'page',
    pageId: 'pagehall',
  })
})
