// @vitest-environment jsdom
/** The Groups tab, mounted: an answer that comes after its page was left closes nothing opened since (planning#1600). */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ID = `art_${'A'.repeat(22)}`
const state = vi.hoisted(() => ({
  groups: [] as string[],
  /** The answers the spec gives when it wants to. */
  waits: new Map<string, Promise<unknown>>(),
  calls: [] as { readonly method: string; readonly input: unknown }[],
  /** Set: the file chooser answers when it resolves. */
  pick: null as Promise<void> | null,
  /** The files whose bytes went to the hub before the app let them go. */
  uploaded: [] as string[],
  released: [] as string[],
}))
interface ButtonProps {
  readonly label: string
  readonly onPress?: () => void
  readonly disabled?: boolean
}
interface FieldProps {
  readonly label: string
  readonly value: string
  readonly onChangeText: (text: string) => void
}
interface SheetProps {
  readonly title: string
  readonly headerRight?: React.ReactNode
  readonly children: React.ReactNode
}
interface ToolbarProps {
  readonly actions: readonly { readonly label: string; readonly onPress: () => void }[]
}
/** What this viewer does not have: the app must stand without it. */
const ABSENT = vi.hoisted(() => [
  'KitRichText',
  'useKitShareFile',
  'Selector',
  'useKitSendTestCall',
  'MediaGallery',
  'useKitShareMedia',
])
const fields = vi.hoisted(() => new Map<string, (text: string) => void>())

vi.mock('@dominevo/viewer-kit', async () => {
  const nothing = (): null => null
  const button = (p: ButtonProps): React.JSX.Element =>
    React.createElement('button', { onClick: p.onPress, disabled: p.disabled }, p.label)
  return {
    Icon: (await import('./host-stubs/kit-icon.js')).Icon,
    FilterChip: button,
    Button: button,
    ActionSheet: nothing,
    EmptyState: nothing,
    ErrorState: nothing,
    SheetIconButton: nothing,
    SegmentedControl: nothing,
    SaveDiscardBar: (p: { readonly onSave: () => void }) =>
      button({ label: 'Save', onPress: p.onSave }),
    SwatchGrid: nothing,
    SkeletonBox: nothing,
    ScreenToolbar: (p: ToolbarProps) =>
      React.createElement('nav', null, ...p.actions.map((a) => button(a))),
    TextField: (p: FieldProps) => {
      fields.set(p.label, p.onChangeText)
      return React.createElement('p', { 'data-field': p.label }, p.value)
    },
    KitScreenScroll: (p: { readonly children: React.ReactNode }) => p.children,
    PickerSheet: (p: SheetProps) =>
      React.createElement('section', { 'data-title': p.title }, p.headerRight, p.children),
    useKitBottomInset: () => 0,
    kitScrollBottomPadding: () => 0,
    useKitTheme: () => ({ colors: { primary: '#ff8800' } }),
    useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
    useKitFrameActive: () => true,
    useKitPushStatus: () => ({ deviceName: null }),
    ...Object.fromEntries(ABSENT.map((name) => [name, undefined])),
    useKitClipboard: () => undefined,
    useKitFileUpload: () => upload,
    useCapClient: () => client,
    useHubUrl: () => hubUrl,
    useAuthHeaders: () => noHeaders,
    useConfirm: () => yes,
    useNotice: () => noHeaders,
  }
})
const hubUrl = (path: string): string => `https://192.168.1.5${path}`
const noHeaders = (): undefined => undefined
const yes = async (): Promise<boolean> => true
const upload = {
  pickFiles: async () => {
    await state.pick
    return [{ name: 'face.png', size: 1, handle: 'h1', mimeType: 'image/png' }]
  },
  uploadFile: async (handle: string) => {
    if (!state.released.includes(handle)) state.uploaded.push(handle)
    return { ok: true, status: 200, body: JSON.stringify({ id: ID, width: 40, height: 20 }) }
  },
  release: async (handle: string) => void state.released.push(handle),
}
const answer = async (_cap: string, method: string, input: unknown): Promise<unknown> => {
  state.calls.push({ method, input })
  const wait = state.waits.get(method)
  if (wait !== undefined) return wait
  switch (method) {
    case 'getOwnUnread':
      return { total: 0, groups: [] }
    case 'listOwn':
      return {
        groups: state.groups.map((name) => ({
          id: `g-${name}`,
          name,
          glyph: null,
          color: null,
          image: null,
          members: [],
          hasMagicCode: true,
        })),
      }
    case 'listMine':
      return [{ deviceId: 7, name: 'Phone' }]
    case 'presets':
      return { presets: [] }
    case 'createOwn':
      return { id: 'g-new' }
    case 'rotateMagicCode':
      return { code: 'fixture-secret-1' }
    case 'requestImageUpload':
      return { ok: true, path: 'up/1' }
    default:
      return { ok: true }
  }
}
const client = { query: answer, mutate: answer }

import { GroupsTab } from '../GroupsTab.js'

let host: HTMLElement
let root: Root
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0))
const press = (label: string): Promise<void> =>
  act(async () => {
    const button = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === label || b.getAttribute('aria-label') === label,
    )
    if (button === undefined) throw new Error(`no button ${label}`)
    button.click()
    await settle()
  })
const hold = (method: string): ((value: unknown) => Promise<void>) => {
  let give: (value: unknown) => void = () => undefined
  const promise = new Promise<unknown>((resolve) => {
    give = resolve
  })
  state.waits.set(method, promise)
  return (value) =>
    act(async () => {
      state.waits.delete(method)
      give(value)
      await settle()
    })
}
const later = (): { readonly promise: Promise<void>; readonly give: () => Promise<void> } => {
  let done: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    done = resolve
  })
  return {
    promise,
    give: () =>
      act(async () => {
        done()
        await settle()
      }),
  }
}
const type = (field: string, text: string): Promise<void> =>
  act(async () => fields.get(field)?.(text))
const calls = (method: string): number => state.calls.filter((c) => c.method === method).length
const page = (): string | null | undefined =>
  host.querySelector('section')?.getAttribute('data-title')

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(state, {
    groups: ['House', 'Garden'],
    calls: [],
    pick: null,
    uploaded: [],
    released: [],
  })
  state.waits.clear()
  fields.clear()
  host = document.createElement('div')
  root = createRoot(host)
  await act(async () => {
    root.render(
      React.createElement(GroupsTab, {
        userId: 'u1',
        isAdmin: false,
        onOpenHistory: () => undefined,
      }),
    )
    await settle()
  })
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})

describe('an answer that comes after its page was left', () => {
  it('a deleted group closes its own page', async () => {
    await press('House')
    expect(page()).toBe('House')
    state.groups = ['Garden']
    await press('Delete group')
    expect(page()).toBeUndefined()
  })
  it('a deleted group leaves the group opened since open, and the list is read again', async () => {
    const deleted = hold('deleteOwn')
    await press('House')
    await press('Delete group')
    await press('Close')
    await press('Garden')
    const reads = calls('listOwn')
    state.groups = ['Garden']
    await deleted({ ok: true })
    expect(calls('deleteOwn')).toBe(1)
    expect(page()).toBe('Garden')
    expect(calls('listOwn')).toBe(reads + 1)
    expect(host.textContent).not.toContain('House')
  })
  it('a deleted group leaves the form of a new one open, with what was typed', async () => {
    const deleted = hold('deleteOwn')
    await press('House')
    await press('Delete group')
    await press('Close')
    await press('New group')
    await type('Name', 'Pets')
    await deleted({ ok: true })
    expect(page()).toBe('New group')
    expect(host.querySelector('[data-field="Name"]')?.textContent).toBe('Pets')
  })
  it('a saved group, and a changed code, leave the group opened since open', async () => {
    const saved = hold('updateOwn')
    const changed = hold('rotateMagicCode')
    await press('House')
    await type('Name', 'Home')
    await press('Save')
    await press('Change code')
    await press('Close')
    await press('Garden')
    await type('Name', 'Orchard')
    await saved({ ok: true })
    await changed({ code: 'fixture-secret-2' })
    expect(page()).toBe('Garden')
    expect(host.querySelector('[data-field="Name"]')?.textContent).toBe('Orchard')
  })
  it('a created group leaves the group opened since open', async () => {
    const created = hold('createOwn')
    await press('New group')
    await type('Name', 'Pets')
    await press('Create group')
    await press('Close')
    await press('Garden')
    await created({ id: 'g-new' })
    expect(page()).toBe('Garden')
  })
  it('a created group does not take away the choice of its image', async () => {
    const created = hold('createOwn')
    await press('New group')
    await type('Name', 'Pets')
    await press('Create group')
    await press('Image')
    await created({ id: 'g-new' })
    expect(page()).toBe('Group image')
    await press('Choose an image')
    expect(page()).toBe('Frame the image')
    expect(state.calls.find((c) => c.method === 'requestImageUpload')?.input).toEqual({
      groupId: 'g-new',
    })
  })
  it('a created group keeps the address being typed for its image, and brings that image over', async () => {
    const created = hold('createOwn')
    await press('New group')
    await type('Name', 'Pets')
    await press('Create group')
    await press('Image')
    await press('From web address')
    await type('Address of the image', 'https://example.com/pe')
    await created({ id: 'g-new' })
    expect(host.querySelector('[data-field="Address of the image"]')?.textContent).toBe(
      'https://example.com/pe',
    )
    await type('Address of the image', 'https://example.com/pets.png')
    await press('Use this address')
    expect(state.calls.find((c) => c.method === 'importImageUrl')?.input).toEqual({
      groupId: 'g-new',
      url: 'https://example.com/pets.png',
    })
    expect(calls('createOwn')).toBe(1)
  })
  it('a created group keeps the file chooser that is open, and gets the file', async () => {
    const created = hold('createOwn')
    const picked = later()
    state.pick = picked.promise
    await press('New group')
    await type('Name', 'Pets')
    await press('Create group')
    await press('Image')
    await press('Choose an image')
    await created({ id: 'g-new' })
    await picked.give()
    expect(page()).toBe('Frame the image')
    expect(state.uploaded).toEqual(['h1'])
  })
  it('a created group whose image was not chosen after all is finished by going back', async () => {
    const created = hold('createOwn')
    await press('New group')
    await type('Name', 'Pets')
    await press('Create group')
    await press('Image')
    await created({ id: 'g-new' })
    await press('Close')
    expect(page()).toBeUndefined()
    expect(calls('createOwn')).toBe(1)
  })
  it('a created group gets the image chosen while it was being created', async () => {
    const created = hold('createOwn')
    await press('New group')
    await type('Name', 'Pets')
    await press('Create group')
    await press('Image')
    await press('Choose an image')
    await created({ id: 'g-new' })
    expect(page()).toBe('Frame the image')
    expect(calls('createOwn')).toBe(1)
  })
})
