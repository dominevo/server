/**
 * The scrolling body of the Notification rules section page ends with the room the shell's bottom bar takes (host API 8, planning#1241),
 * and draws nothing extra on a host that has no `useKitBottomInset` (host API 7 pads the body itself).
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const host: { inset: (() => number) | undefined } = { inset: () => 80 }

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
    ScrollView: el('main'),
    Text: el('span'),
    Pressable: el('button'),
    TextInput: el('input'),
    StyleSheet: { create: <T>(s: T): T => s, hairlineWidth: 1 },
  }
})
vi.mock('@dominevo/viewer-kit', () => ({
  get useKitBottomInset() {
    return host.inset
  },
  ScreenToolbar: () => null,
  EmptyState: () => null,
  Section: (p: { children?: React.ReactNode }) => React.createElement('div', null, p.children),
  SkeletonBox: () => null,
  Icon: () => null,
  MenuRow: () => null,
  useKitTheme: () => ({ colors: {} }),
  useT: () => (k: string, fb?: string) => fb ?? k,
}))
vi.mock('../use-nc-t.js', () => ({ useNcT: () => (k: string) => k }))

import { SectionRoot } from '../NcUi.js'

const draw = (): string =>
  renderToStaticMarkup(
    React.createElement(SectionRoot, { title: 'T', children: React.createElement('i') }),
  )

beforeEach(() => {
  host.inset = () => 80
})

describe('the Notification rules section page: bottom bar inset', () => {
  it('ends with a spacer as tall as the bar', () => {
    expect(draw()).toMatch(
      /data-testid="bottom-inset-spacer"[^>]*data-height="80"|data-height="80"[^>]*data-testid="bottom-inset-spacer"/,
    )
  })
  it('draws no spacer on a host without useKitBottomInset', () => {
    host.inset = undefined
    expect(draw()).not.toContain('bottom-inset-spacer')
  })
})
