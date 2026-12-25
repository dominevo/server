// @vitest-environment jsdom
/** The shell never goes elsewhere over an open file on its own: it asks the file screens, and they decide when. */
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hostFixture } from './net-fixtures.js'
import { draw, DRAWN, piece, press, settle, STORAGE, type Drawing } from './host-fakes.js'

const waiting: (() => void)[] = []
const FILES = {
  state: null,
  covers: false,
  whenFree: (run: () => void) => {
    waiting.push(run)
  },
}
const answered = <T>(data: T) => ({ data, error: null, reload: () => undefined })
const HOSTS = answered([hostFixture(), hostFixture({ id: 'h2', label: 'Other' })])
const NONE = answered([])
const ME = answered({ userId: 'u1' })
const DIRECTORY = answered(null)

vi.mock('react-native', async () => (await import('./host-fakes.js')).nativeFake)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-fakes.js')).kitFake)
vi.mock('../net-api.js', () => ({
  useNetMe: () => ME,
  useHosts: () => HOSTS,
  useKnownHosts: () => NONE,
  useIdentities: () => NONE,
  useNodeDirectory: () => DIRECTORY,
  useBrowsable: () => NONE,
  useMyShells: () => NONE,
}))
vi.mock('../OpenFiles.js', () => ({ useOpenFiles: () => FILES }))
vi.mock('../use-net-t.js', () => ({ useNetT: () => (key: string) => key }))
vi.mock('../NetClipboard.js', () => ({ NetClipboardProvider: piece('NetClipboardProvider') }))
vi.mock('../NetUploads.js', () => ({ useHostUploadsControl: () => null }))
vi.mock('../NetUi.js', () => ({
  ActionButton: () => null,
  BlockSkeleton: () => null,
  Chip: () => null,
  ReadWarning: () => null,
  NetRefreshContext: React.createContext(null),
}))
vi.mock('../MachineSide.js', () => ({ MACHINE_SIDE_WIDTH: 1, MachineSide: piece('MachineSide') }))
vi.mock('../HostPicker.js', () => ({ HostPicker: piece('HostPicker') }))
vi.mock('../HostChrome.js', () => ({
  HostChrome: () => null,
  HostFrame: () => null,
  InsetProbe: () => null,
}))
vi.mock('../ElsewhereShells.js', () => ({ ElsewhereShells: () => null }))
vi.mock('../FilePanes.js', () => ({ FilePanes: () => null }))
vi.mock('../FilesTab.js', () => ({ FilesTab: () => null }))
vi.mock('../FileMediaView.js', () => ({ FileMediaView: () => null }))
vi.mock('../FileScreen.js', () => ({ FileScreen: () => null }))
vi.mock('../HostForm.js', () => ({ HostForm: () => null }))
vi.mock('../HostWorkspace.js', () => ({ HostWorkspace: () => null }))
vi.mock('../IdentityEditor.js', () => ({ IdentityEditor: () => null }))
vi.mock('../TerminalLayer.js', () => ({ TerminalLayer: () => null }))
vi.mock('../ToolsPane.js', () => ({ ToolsPane: () => null }))

import { NetShell } from '../NetShell.js'

const title = (): unknown => DRAWN.get('ScreenToolbar')?.['title']
const section = (): unknown => DRAWN.get('SegmentedTabs')?.['value']
/** The person let the file go. */
async function free(): Promise<void> {
  const run = waiting.shift()
  if (run === undefined) throw new Error('nothing was asked')
  act(run)
  await settle()
}

let drawing: Drawing
beforeEach(async () => {
  waiting.length = 0
  STORAGE.ready = true
  drawing = draw(() => React.createElement(NetShell))
  await settle()
  press('MachineSide', 'onOpen', 'h1')
  await free()
  expect(title()).toBe('Router')
})
afterEach(() => {
  drawing.close()
  STORAGE.ready = false
})

describe('going elsewhere while a file is open', () => {
  it('another machine waits for the file to be let go', async () => {
    press('MachineSide', 'onOpen', 'h2')
    expect(title()).toBe('Router')
    await free()
    expect(title()).toBe('Other')
  })
  it('a machine picked from the list waits as well', async () => {
    press('MachineSide', 'onAdd')
    press('HostPicker', 'onPick', HOSTS.data[1])
    expect(title()).toBe('Router')
    await free()
    expect(title()).toBe('Other')
  })
  it('another section waits', async () => {
    expect(section()).toBe('terminal')
    press('SegmentedTabs', 'onChange', 'tools')
    expect(section()).toBe('terminal')
    await free()
    expect(section()).toBe('tools')
  })
  it('closing the machine waits', () => {
    press('MachineSide', 'onClose', 'h1')
    expect(waiting).toHaveLength(1)
  })
})
