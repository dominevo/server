// @vitest-environment jsdom
/** Who asks again for a file still being made, and when nobody does (planning#1754). */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ active: true }))
const query = vi.fn()
const client = { query, mutate: query }
vi.mock('@dominevo/viewer-kit', async () => ({
  Icon: (await import('./host-stubs/kit-icon.js')).Icon,
  SkeletonBox: () => React.createElement('div', { 'data-kit': 'skeleton' }),
  MediaViewer: () => null,
  useKitTheme: () => ({ colors: {} }),
  useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
  useKitFrameActive: () => state.active,
  useCapClient: () => client,
  useHubUrl: () => (path: string) => path,
  useAuthHeaders: () => () => undefined,
}))

import { AttachmentStage } from '../AttachmentStage.js'
import type { ArtifactChecks } from '../artifact-files.js'
import { InboxThumb } from '../InboxThumb.js'
import { MakingFiles } from '../MakingFiles.js'
import { makingAttachments } from '../inbox-attachments.js'
import type { InboxEntry } from '../inbox-schemas.js'
import { useArtifactChecks } from '../use-artifact-checks.js'

const NOW = 1_800_000_000_000
const MAKING = { artifact: null, making: { readyAtMs: NOW + 8_000, giveUpAtMs: NOW + 30_000 } }
const FOUND = {
  artifact: {
    id: 'g',
    kind: 'x',
    mediaType: 'gif',
    mime: 'image/gif',
    sizeBytes: 1,
    createdAt: 1,
    capturedAt: 1,
    deviceId: null,
    downloadPath: '/a/g',
  },
}
const ENTRY: InboxEntry = {
  id: 'e',
  at: 1,
  title: 'T',
  body: '',
  kind: 'k',
  media: [
    { kind: 'still', ref: 'artifact:s' },
    { kind: 'gif', ref: 'artifact:g' },
  ],
}

let host: HTMLElement
let root: Root
let checks: ArtifactChecks
const Probe = ({ ids }: { readonly ids: readonly string[] }): null => {
  checks = useArtifactChecks(ids).checks
  return null
}
const draw = (node: React.ReactElement): Promise<void> => act(async () => root.render(node))
const probe = (...ids: string[]): Promise<void> => draw(React.createElement(Probe, { ids }))
const pass = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const stage = (picked: string): Promise<void> =>
  draw(
    React.createElement(AttachmentStage, {
      entry: ENTRY,
      title: 'T',
      picked,
      onPick: () => undefined,
      playing: false,
      onPlay: () => undefined,
      selecting: false,
      onPress: () => undefined,
      onLongPress: () => undefined,
    }),
  )

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  state.active = true
  checks = new Map()
  query.mockReset().mockResolvedValue(MAKING)
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a file the hub is still making', () => {
  it('is asked for again until it is there, never twice in a second', async () => {
    await probe('g')
    expect(checks.get('g')).toEqual({ state: 'making' })
    expect(query).toHaveBeenCalledTimes(1)
    await pass(999)
    expect(query).toHaveBeenCalledTimes(1)
    await pass(9_000)
    expect(query.mock.calls.length).toBeGreaterThan(2)
    expect(query.mock.calls.length).toBeLessThanOrEqual(10)
    query.mockResolvedValue(FOUND)
    await pass(3_000)
    expect(checks.get('g')).toMatchObject({ state: 'found', late: true })
    const asked = query.mock.calls.length
    await pass(60_000)
    expect(query).toHaveBeenCalledTimes(asked)
  })

  it('is gone when the hub gave it up', async () => {
    await probe('g')
    query.mockResolvedValue({ artifact: null })
    await pass(3_000)
    expect(checks.get('g')).toEqual({ state: 'absent' })
    const asked = query.mock.calls.length
    await pass(60_000)
    expect(query).toHaveBeenCalledTimes(asked)
  })

  it('stops after five minutes, whatever the hub says', async () => {
    await probe('g')
    await pass(5 * 60_000 + 5_000)
    expect(checks.get('g')).toEqual({ state: 'failed' })
    const asked = query.mock.calls.length
    await pass(60_000)
    expect(query).toHaveBeenCalledTimes(asked)
  })

  it('is left alone when the screen closes, names another file or is covered by another app', async () => {
    await probe('g')
    await probe('s')
    const asked = (): number =>
      query.mock.calls.filter((c) => JSON.stringify(c).includes('"g"')).length
    const before = asked()
    await pass(10_000)
    expect(asked()).toBe(before)
    await probe('g')
    await pass(100)
    expect(asked()).toBe(before + 1)
    state.active = false
    await probe('g')
    await pass(10_000)
    expect(asked()).toBe(before + 1)
    state.active = true
    await probe('g')
    await pass(100)
    expect(asked()).toBe(before + 2)
    act(() => root.unmount())
    await pass(60_000)
    expect(asked()).toBe(before + 2)
    expect(vi.getTimerCount()).toBe(0)
    root = createRoot(host)
  })

  it('a hub that does not say so, or says it wrong, is answered as before', async () => {
    for (const making of [undefined, null, 'soon', {}, { readyAtMs: 1.5, giveUpAtMs: 2 }]) {
      query.mockReset().mockResolvedValue({ artifact: null, making })
      const id = `m${JSON.stringify(making)}`
      await probe(id)
      expect(checks.get(id)).toEqual({ state: 'absent' })
      await pass(10_000)
      expect(query).toHaveBeenCalledTimes(1)
    }
  })

  it('loads on the stage with its words, and becomes the file in place', async () => {
    await stage('g')
    expect(host.querySelector('[data-kit="skeleton"]')).not.toBeNull()
    expect(host.textContent).toContain('Still being made')
    expect(host.textContent).not.toContain('No longer available')
    expect(host.querySelector('[data-testid="nc-stage-full"]')).toBeNull()
    query.mockResolvedValue(FOUND)
    await pass(3_000)
    expect(host.querySelector('[data-testid="nc-stage-making"]')).toBeNull()
    expect(host.querySelector('img')?.getAttribute('src')).toBe('/a/g')
  })

  it('is a loading tile with its name in the open entry', async () => {
    const files = makingAttachments(ENTRY, new Map([['g', { state: 'making' }]]))
    expect(files.map((f) => f.id)).toEqual(['g'])
    await draw(React.createElement(MakingFiles, { files }))
    expect(host.querySelector('[data-testid="nc-making-g"] [data-kit="skeleton"]')).not.toBeNull()
    expect(host.textContent).toBe('GIFStill being made')
  })

  it('in a row is a picture that is not there yet: no mark of a lost file, no second read', async () => {
    await draw(React.createElement(InboxThumb, { reference: 'artifact:g', style: {} }))
    expect(host.querySelector('i')?.getAttribute('data-icon')).toBe('image')
    expect(host.querySelector('[aria-label="Still being made"]')).not.toBeNull()
    await pass(60_000)
    expect(query).toHaveBeenCalledTimes(1)
    query.mockResolvedValue({ artifact: null })
    await draw(React.createElement(InboxThumb, { reference: 'artifact:x', style: {} }))
    expect(host.querySelector('i')?.getAttribute('data-icon')).toBe('file-x')
  })
})
