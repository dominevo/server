// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
const viewer = vi.fn()
const zoom = vi.hoisted(() => ({ on: false }))
vi.mock('@dominevo/viewer-kit', async () => ({
  Icon: (await import('./host-stubs/kit-icon.js')).Icon,
  useKitTheme: () => ({ colors: {} }),
  useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
  useCapClient: () => client,
  useHubUrl: () => (path: string) => `https://hub.example.com${path}`,
  useAuthHeaders: () => () => ({ Authorization: 'Bearer fixture' }),
  MediaViewer: (p: { readonly media: unknown; readonly zoomImage: boolean }) => {
    viewer(p.media)
    zoom.on = p.zoomImage
    return null
  },
}))
const client = { query, mutate: query }

import { AttachmentStage } from '../AttachmentStage.js'
import type { InboxEntry } from '../inbox-schemas.js'
import { drawnSources } from './host-stubs/expo-image.js'
import { Platform } from './host-stubs/react-native.js'

const file = (id: string, mediaType: string): unknown => ({
  artifact: {
    id,
    kind: 'x',
    mediaType,
    mime: 'x/y',
    sizeBytes: 1,
    createdAt: 1,
    capturedAt: 1,
    deviceId: null,
    downloadPath: `/a/${id}`,
    ...(mediaType === 'video' ? { posterArtifactId: 'poster' } : {}),
  },
})
const ENTRY: InboxEntry = {
  id: 'e',
  at: 1,
  title: 'T',
  body: '',
  kind: 'k',
  media: [
    { kind: 'still', ref: 'artifact:a' },
    { kind: 'clip', ref: 'artifact:c' },
    { kind: 'audio', ref: 'artifact:s' },
  ],
}
const onPlay = vi.fn()
const onPick = vi.fn()
let host: HTMLElement
let root: Root
const draw = async (
  over: Partial<React.ComponentProps<typeof AttachmentStage>> = {},
): Promise<void> => {
  await act(async () =>
    root.render(
      React.createElement(AttachmentStage, {
        entry: ENTRY,
        title: 'T',
        picked: undefined,
        onPick,
        playing: false,
        onPlay,
        selecting: false,
        onPress: () => undefined,
        onLongPress: () => undefined,
        ...over,
      }),
    ),
  )
}
const byId = (id: string): HTMLElement | null => host.querySelector(`[data-testid="${id}"]`)
const asked = (): unknown[] =>
  query.mock.calls.map((c) => JSON.stringify(c)).map((s) => /art?i?f?a?c?t?Id":"(\w+)/.exec(s)?.[1])

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  viewer.mockReset()
  onPlay.mockReset()
  onPick.mockReset()
  query.mockReset().mockImplementation(async (_cap: string, _method: string, input: unknown) => {
    const id = /"artifactId":"(\w+)"/.exec(JSON.stringify(input))?.[1] ?? ''
    if (id === 'gone') return { artifact: null }
    if (id === 'lost') throw new Error('offline')
    return file(id, id === 'c' ? 'video' : id === 's' ? 'audio' : 'image')
  })
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})

const only = (id: string, kind: 'still' | 'clip' | 'audio' = 'still'): InboxEntry => ({
  ...ENTRY,
  media: [{ kind, ref: `artifact:${id}` }],
})

describe('the attachments of an open card', () => {
  it('asks only for the file it shows', async () => {
    await draw()
    expect(asked()).toEqual(['a'])
    expect(host.querySelector('img')?.getAttribute('src')).toBe('https://hub.example.com/a/a')
  })
  it('offers a choice only when there is more than one', async () => {
    await draw()
    expect(byId('nc-stage-tab-c')).not.toBeNull()
    act(() => byId('nc-stage-tab-c')?.click())
    expect(onPick).toHaveBeenCalledWith('c')
    await draw({ entry: only('a') })
    expect(host.querySelector('[data-testid^="nc-stage-tab"]')).toBeNull()
  })
  it('never plays a clip or a sound by itself: the poster stands until a tap', async () => {
    await draw({ picked: 'c' })
    expect(host.querySelector('video')).toBeNull()
    expect(host.querySelector('img')?.getAttribute('src')).toBe('https://hub.example.com/a/poster')
    act(() => byId('nc-stage-play')?.click())
    expect(onPlay).toHaveBeenCalledWith(true)
    await draw({ picked: 'c', playing: true })
    expect(host.querySelector('video')?.getAttribute('data-src')).toBe(
      'https://hub.example.com/a/c',
    )
    await draw({ picked: 's' })
    expect(host.querySelector('video')).toBeNull()
  })
  it('stops being the one that plays when it leaves the screen or shows another file', async () => {
    await draw({ picked: 'c', playing: true })
    act(() => byId('nc-stage-tab-a')?.click())
    expect(onPlay).toHaveBeenLastCalledWith(false)
    onPlay.mockReset()
    act(() => root.unmount())
    expect(onPlay).toHaveBeenCalledWith(false)
    root = createRoot(host)
  })
  it('says a removed file is gone, and lets a failed read be asked again', async () => {
    await draw({ entry: only('gone') })
    expect(host.textContent).toContain('No longer available')
    expect(byId('nc-stage-full')).toBeNull()
    await draw({ entry: only('lost') })
    expect(host.textContent).toContain('Could not be checked')
    query.mockResolvedValue(file('lost', 'image'))
    await act(async () => byId('nc-stage-retry')?.click())
    expect(host.querySelector('img')?.getAttribute('src')).toBe('https://hub.example.com/a/lost')
  })
  it('says so when the picture does not load', async () => {
    await draw({ entry: only('a') })
    act(() => void host.querySelector('img')?.dispatchEvent(new Event('error')))
    expect(host.textContent).toContain('Could not be loaded')
  })
  it('opens the shown file full screen, and stops the one playing in the card', async () => {
    await draw({ picked: 'c', playing: true })
    act(() => byId('nc-stage-full')?.click())
    expect(onPlay).toHaveBeenLastCalledWith(false)
    expect(viewer).toHaveBeenLastCalledWith({
      kind: 'video',
      url: 'https://hub.example.com/a/c',
      headers: { Authorization: 'Bearer fixture' },
    })
  })
  it('draws the full screen once: a list that changes behind it does not load the picture again', async () => {
    await draw({ entry: only('a') })
    act(() => byId('nc-stage-full')?.click())
    const drawn = viewer.mock.calls.length
    expect(drawn).toBeGreaterThan(0)
    await draw({ entry: { ...only('a'), read: true } })
    expect(viewer).toHaveBeenCalledTimes(drawn)
  })
  it('keeps the same source for the picture of a card that is drawn again', async () => {
    drawnSources.length = 0
    await draw({ entry: only('a') })
    await draw({ entry: { ...only('a'), read: true } })
    expect(drawnSources.length).toBeGreaterThan(0)
    expect(new Set(drawnSources).size).toBe(1)
  })
  it('zooms on a phone and not on the web, where the zoomed picture would not show', async () => {
    await draw({ entry: only('a') })
    act(() => byId('nc-stage-full')?.click())
    expect(zoom.on).toBe(true)
    Platform.OS = 'web'
    await draw({ entry: only('c', 'clip') })
    Platform.OS = 'ios'
    expect(zoom.on).toBe(false)
  })
  it('offers neither play nor full screen while the list is choosing', async () => {
    await draw({ picked: 'c', selecting: true })
    expect(byId('nc-stage-play')).toBeNull()
    expect(byId('nc-stage-full')).toBeNull()
  })
})
