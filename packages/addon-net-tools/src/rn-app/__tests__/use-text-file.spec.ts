// @vitest-environment jsdom
/** A followed file is asked for its new bytes only while somebody can see it, and one question at a time. */
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NetBytesError } from '../net-transfer.js'
import type { RangeBytes } from '../text-window.js'
import { appGoes, draw, FRAME, type Drawing } from './host-fakes.js'

const read = vi.fn<() => Promise<RangeBytes>>()
vi.mock('react-native', async () => (await import('./host-fakes.js')).nativeFake)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-fakes.js')).kitFake)
vi.mock('../byte-read.js', () => ({ readRange: () => read() }))
vi.mock('../NetProblem.js', () => ({ useProblem: () => () => undefined }))

import { FOLLOW_EVERY_MS, FOLLOW_RETRY_MS } from '../file-limits.js'
import { useTextFile, type TextFile } from '../use-text-file.js'

const FILE = {
  address: { hostId: 'h1', shareId: 's1', path: 'app.log' },
  name: 'app.log',
  size: 2,
  modifiedAt: 1,
  permissions: null,
  hostLabel: 'Host',
  shareLabel: 'Share',
  readOnly: false,
}
const START: RangeBytes = { kind: 'part', bytes: new TextEncoder().encode('a\n'), from: 0, size: 2 }
const SAME: RangeBytes = { kind: 'past-end', size: 2 }
const shown: { file: TextFile | null } = { file: null }
function Screen(): null {
  shown.file = useTextFile({ file: FILE, probe: false, grows: true, follow: true })
  return null
}
const pass = (ms: number): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

let drawing: Drawing
beforeEach(async () => {
  vi.useFakeTimers()
  FRAME.active = true
  read.mockReset().mockResolvedValue(SAME).mockResolvedValueOnce(START)
  drawing = draw(() => React.createElement(Screen))
  await pass(0)
})
afterEach(() => {
  drawing.close()
  vi.useRealTimers()
})

describe('following a file on the screen', () => {
  it('asks again and again while it is seen', async () => {
    const before = read.mock.calls.length
    await pass(FOLLOW_EVERY_MS * 3)
    expect(read.mock.calls.length).toBe(before + 3)
  })
  it('asks nothing while the app is in the background, and goes on after', async () => {
    appGoes('background')
    const before = read.mock.calls.length
    await pass(FOLLOW_EVERY_MS * 5)
    expect(read.mock.calls.length).toBe(before)
    appGoes('active')
    await pass(0)
    expect(read.mock.calls.length).toBe(before + 1)
  })
  it('asks nothing while another app of the viewer is on the screen', async () => {
    FRAME.active = false
    drawing.redraw()
    const before = read.mock.calls.length
    await pass(FOLLOW_EVERY_MS * 5)
    expect(read.mock.calls.length).toBe(before)
  })
  it('never asks a second time while the first is awaited, pause and return included', async () => {
    read.mockReturnValue(new Promise(() => undefined))
    await pass(FOLLOW_EVERY_MS)
    const before = read.mock.calls.length
    appGoes('background')
    appGoes('active')
    await pass(FOLLOW_EVERY_MS * 3)
    expect(read.mock.calls.length).toBe(before)
  })
  it('a read given up says so, and the next one takes it back', async () => {
    read.mockRejectedValueOnce(new NetBytesError('timeout', 0))
    await pass(FOLLOW_EVERY_MS)
    expect(shown.file?.text).toMatchObject({ phase: 'ready', stalled: true })
    await pass(FOLLOW_RETRY_MS)
    expect(shown.file?.text).toMatchObject({ phase: 'ready', stalled: false })
  })
})
