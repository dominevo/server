// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/viewer-kit', async () => ({
  Icon: (await import('./host-stubs/kit-icon.js')).Icon,
  useKitTheme: () => ({ colors: {} }),
  useHubUrl: () => (path: string) => `https://hub.example.com${path}`,
  useAuthHeaders: () => () => ({ Authorization: 'Bearer fixture' }),
}))

import { GroupAvatar } from '../GroupAvatar.js'
import type { GroupLook } from '../groups-model.js'

const IMAGE = 'art_AAAAAAAAAAAAAAAAAAAAAA'
const OTHER = 'art_BBBBBBBBBBBBBBBBBBBBBB'
let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})
const draw = (look: GroupLook): void =>
  act(() => root.render(React.createElement(GroupAvatar, { look, name: 'door' })))
const img = (): HTMLImageElement | null => host.querySelector('img')
const fire = (type: 'load' | 'error'): void => act(() => void img()?.dispatchEvent(new Event(type)))

describe('the face of a group', () => {
  it('reads the image from the hub with the credential of the host, over the glyph until it is there', () => {
    draw({ glyph: 'door', color: null, imageId: IMAGE })
    expect(img()?.getAttribute('src')).toBe(`https://hub.example.com/addon/artifacts/a/${IMAGE}`)
    expect(img()?.dataset['auth']).toBe('Bearer fixture')
    expect(host.querySelector('i')).not.toBeNull()
    fire('load')
    expect(host.querySelector('i')).toBeNull()
  })

  it('falls back to the glyph when the image is refused or gone, and tries a new image', () => {
    draw({ glyph: 'door', color: null, imageId: IMAGE })
    fire('error')
    expect(img()).toBeNull()
    expect(host.querySelector('i')?.dataset['icon']).toBe('door-open')
    draw({ glyph: 'door', color: null, imageId: OTHER })
    expect(img()?.getAttribute('src')).toContain(OTHER)
  })

  it('draws the first letter when the group chose neither', () => {
    draw({ glyph: null, color: null, imageId: null })
    expect(img()).toBeNull()
    expect(host.textContent).toBe('D')
  })
})
