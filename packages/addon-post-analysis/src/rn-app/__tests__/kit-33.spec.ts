import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

const action = { id: 'delete', label: 'Delete', onPress: () => undefined }
const face = React.createElement('i', null, 'face')

/** The app's module over a viewer that has, or lacks, the pieces of host API 33. */
async function load(extra: Readonly<Record<string, unknown>>) {
  vi.resetModules()
  vi.doMock('../kit24.js', () => ({
    FilterChip: (p: { readonly label: string; readonly leading?: React.ReactNode }) =>
      React.createElement('b', null, p.leading, p.label),
  }))
  vi.doMock('@dominevo/viewer-kit', () => extra)
  return import('../kit-33.js')
}
const chip = (m: Awaited<ReturnType<typeof load>>): string =>
  renderToStaticMarkup(
    React.createElement(m.FaceChip, {
      label: 'House',
      active: false,
      onPress: () => undefined,
      face,
    }),
  )
const row = (m: Awaited<ReturnType<typeof load>>): string =>
  renderToStaticMarkup(React.createElement(m.RowSwipe, { actions: [action], children: 'row' }))

afterEach(() => {
  vi.doUnmock('../kit24.js')
  vi.doUnmock('@dominevo/viewer-kit')
})

describe('the row swipe and the face on a chip', () => {
  it('are left out on a viewer without them: the row and the chip stay', async () => {
    const m = await load({ __esModule: true })
    expect(row(m)).toBe('row')
    expect(m.swipeProps([action])).toEqual({})
    expect(chip(m)).toBe('<b>House</b>')
  })
  it('are used on a viewer that has them', async () => {
    const accessibility = { accessibilityActions: [{ name: 'delete' }] }
    const m = await load({
      SwipeRow: (p: {
        readonly actions: readonly { readonly id: string }[]
        readonly children: React.ReactNode
      }) =>
        React.createElement('u', { 'data-actions': p.actions.map((a) => a.id).join() }, p.children),
      swipeAccessibility: () => accessibility,
    })
    expect(row(m)).toBe('<u data-actions="delete">row</u>')
    expect(m.swipeProps([action])).toBe(accessibility)
    expect(chip(m)).toBe('<b><i>face</i>House</b>')
  })
})
