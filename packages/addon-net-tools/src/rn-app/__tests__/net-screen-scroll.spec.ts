/**
 * The scrolling body of the Net tools section page is the kit's `KitScreenScroll` (host API 13, planning#1268), which
 * clears the shell's bottom bar itself: the page draws no spacer of its own and a raw ScrollView is never used.
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => {
  const el =
    (tag: string) =>
    (props: { children?: React.ReactNode; testID?: string; style?: { height?: number } }) =>
      React.createElement(
        tag,
        { 'data-testid': props.testID, 'data-height': props.style?.height },
        props.children,
      )
  return {
    View: el('div'),
    Text: el('span'),
    Pressable: el('button'),
    TextInput: el('input'),
    StyleSheet: { create: <T>(s: T): T => s, hairlineWidth: 1 },
  }
})
vi.mock('@dominevo/viewer-kit', () => ({
  KitScreenScroll: (p: { children?: React.ReactNode }) =>
    React.createElement('main', { 'data-testid': 'kit-screen-scroll' }, p.children),
  ScreenToolbar: () => null,
  EmptyState: () => null,
  Section: (p: { children?: React.ReactNode }) => React.createElement('div', null, p.children),
  SkeletonBox: () => null,
  Icon: () => null,
  MenuRow: () => null,
  useKitTheme: () => ({ colors: {} }),
  useT: () => (k: string, fb?: string) => fb ?? k,
}))
// The room above the soft keyboard is measured by the host's modules.
vi.mock('../use-keyboard-room.js', () => ({ useKeyboardRoom: () => ({ inset: 0 }) }))
vi.mock('../use-net-t.js', () => ({ useNetT: () => (k: string) => k }))

import { SectionRoot } from '../NetUi.js'

const draw = (): string =>
  renderToStaticMarkup(
    React.createElement(SectionRoot, { title: 'T', children: React.createElement('i') }),
  )

describe('the Net tools section page: screen scroller', () => {
  it('scrolls inside the kit screen scroller', () => {
    expect(draw()).toContain('data-testid="kit-screen-scroll"')
  })
  it('draws no spacer of its own under it', () => {
    expect(draw()).not.toContain('bottom-inset-spacer')
  })
})
