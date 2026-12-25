// @vitest-environment jsdom
/** A new group and "Send from outside", mounted (planning#1600). */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const CODE = 'fixture-secret-1'
const ID = `art_${'A'.repeat(22)}`
const state = vi.hoisted(() => ({
  active: true,
  code: null as string | null,
  answers: new Map<string, unknown>(),
  calls: [] as { readonly method: string; readonly input: unknown }[],
  confirms: [] as string[],
  agree: true,
  notices: [] as unknown[],
  copied: [] as string[],
  picks: [] as { readonly name: string; readonly size: number | null; readonly handle: string }[],
  released: [] as string[],
  signals: [] as (AbortSignal | undefined)[],
  /** Set: the transfer waits for it. */
  transfer: null as Promise<void> | null,
}))
interface ButtonProps {
  readonly label: string
  readonly onPress?: () => void
  readonly active?: boolean
  readonly disabled?: boolean
}
interface FieldProps {
  readonly label: string
  readonly value: string
  readonly error?: string
  readonly onChangeText: (text: string) => void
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
    React.createElement(
      'button',
      { onClick: p.onPress, disabled: p.disabled, 'data-active': String(p.active) },
      p.label,
    )
  return {
    Icon: (await import('./host-stubs/kit-icon.js')).Icon,
    FilterChip: button,
    Button: button,
    ActionSheet: nothing,
    ErrorState: nothing,
    SheetIconButton: nothing,
    SegmentedControl: nothing,
    SaveDiscardBar: nothing,
    SwatchGrid: nothing,
    SkeletonBox: nothing,
    ScreenToolbar: nothing,
    TextField: (p: FieldProps) => {
      fields.set(p.label, p.onChangeText)
      return React.createElement('p', { 'data-field': p.label }, p.value, p.error)
    },
    KitScreenScroll: (p: { readonly children: React.ReactNode }) => p.children,
    PickerSheet: (p: { readonly title: string; readonly children: React.ReactNode }) =>
      React.createElement('section', { 'data-title': p.title }, p.children),
    useKitBottomInset: () => 0,
    kitScrollBottomPadding: () => 0,
    useKitTheme: () => ({ colors: { primary: '#ff8800' } }),
    useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
    useKitFrameActive: () => state.active,
    useKitPushStatus: () => ({ deviceName: null }),
    ...Object.fromEntries(ABSENT.map((name) => [name, undefined])),
    useKitClipboard: () => clipboard,
    useKitFileUpload: () => upload,
    useCapClient: () => client,
    useHubUrl: () => hubUrl,
    useAuthHeaders: () => noHeaders,
    useConfirm: () => confirm,
    useNotice: () => notice,
  }
})
const hubUrl = (path: string): string => `https://192.168.1.5${path}`
const noHeaders = (): undefined => undefined
const notice = (n: unknown): void => void state.notices.push(n)
const confirm = async (o: { readonly title: string }): Promise<boolean> => {
  state.confirms.push(o.title)
  return state.agree
}
const clipboard = {
  copy: async (text: string) => {
    state.copied.push(text)
    return true
  },
}
const upload = {
  pickFiles: async () => {
    const next = state.picks.shift() ?? { name: 'face.png', size: 1, handle: 'h1' }
    return [{ ...next, mimeType: 'image/png' }]
  },
  uploadFile: async (
    _handle: string,
    _request: unknown,
    options?: { readonly signal?: AbortSignal },
  ) => {
    state.signals.push(options?.signal)
    await state.transfer
    return { ok: true, status: 200, body: JSON.stringify({ id: ID, width: 40, height: 20 }) }
  },
  release: async (handle: string) => void state.released.push(handle),
}
const PRESETS = [
  { id: 'dominevo-system', name: 'System updates', glyph: 'gear', color: '#4F46E5', family: 'x' },
  {
    id: 'github',
    name: 'GitHub',
    glyph: 'gear',
    color: '#FFFFFF',
    family: 'service',
    imageUrl: 'https://example.com/logo.png',
  },
]
const answer = async (_cap: string, method: string, input: unknown): Promise<unknown> => {
  state.calls.push({ method, input })
  const special = state.answers.get(method)
  if (special instanceof Error) throw special
  if (special instanceof Promise) return special
  if (special !== undefined) return special
  switch (method) {
    case 'presets':
      return { presets: PRESETS }
    case 'createInstance':
      return { id: 'g-new' }
    case 'revealMagicCode':
      return { code: state.code }
    case 'rotateMagicCode':
      state.code = `${CODE}-new`
      return { code: state.code }
    case 'revokeMagicCode':
      state.code = null
      return { revoked: true }
    case 'requestImageUpload':
      return { ok: true, path: 'up/1' }
    case 'importImageUrl':
      return { ok: true, artifact: { id: ID, width: 40, height: 20 } }
    default:
      return { ok: true }
  }
}
const client = { query: answer, mutate: answer }

import { GroupImagePage } from '../GroupImagePage.js'
import { GroupOutside } from '../GroupOutside.js'
import { NewGroupPage } from '../NewGroupPage.js'

let host: HTMLElement
let root: Root
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0))
const draw = (element: React.ReactElement): Promise<void> =>
  act(async () => {
    root.render(element)
    await settle()
  })
const press = (label: string): Promise<void> =>
  act(async () => {
    const all = [...host.querySelectorAll('button')]
    const button = all.find(
      (b) => b.textContent === label || b.getAttribute('aria-label') === label,
    )
    if (button === undefined) throw new Error(`no button ${label}`)
    button.click()
    await settle()
  })
const type = (field: string, text: string): Promise<void> =>
  act(async () => fields.get(field)?.(text))
const called = (method: string): unknown[] =>
  state.calls.filter((c) => c.method === method).map((c) => c.input)
const text = (): string => host.textContent ?? ''
const title = (): string | null | undefined =>
  host.querySelector('section')?.getAttribute('data-title')

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(state, { active: true, code: CODE, agree: true })
  Object.assign(state, { calls: [], confirms: [], notices: [], copied: [] })
  Object.assign(state, { picks: [], released: [], signals: [], transfer: null })
  state.answers.clear()
  fields.clear()
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})

/** An answer the spec gives when it wants to. */
const later = <T>(): {
  readonly promise: Promise<T>
  readonly answer: (value: T) => Promise<void>
} => {
  let give: (value: T) => void = () => undefined
  const promise = new Promise<T>((resolve) => {
    give = resolve
  })
  return {
    promise,
    answer: (value) =>
      act(async () => {
        give(value)
        await settle()
      }),
  }
}
const onClose = vi.fn()
const onChanged = vi.fn()
const page = (): React.ReactElement =>
  React.createElement(NewGroupPage, {
    devices: [
      { deviceId: 7, name: 'Phone' },
      { deviceId: 8, name: 'Tablet' },
    ],
    phone: { kind: 'found', deviceId: 7 },
    onClose,
    onChanged,
  })

describe('a new group', () => {
  beforeEach(() => {
    onClose.mockReset()
    onChanged.mockReset()
  })
  it('takes the look of a template and keeps the name that was typed', async () => {
    await draw(page())
    await press('System')
    await press('GitHub')
    expect(host.querySelector('[data-field="Name"]')?.textContent).toBe('GitHub')
    await type('Name', 'Backups')
    await press('System')
    await press('Create group')
    expect(called('createInstance')).toMatchObject([
      {
        name: 'Backups',
        values: { glyph: 'gear', color: '#4F46E5', members: [{ targetId: 'dominevo-app-7' }] },
      },
    ])
    expect(onClose).toHaveBeenCalledOnce()
  })
  it('is not created without a name', async () => {
    await draw(page())
    await press('Create group')
    expect(called('createInstance')).toEqual([])
    expect(text()).toContain('Give the group a name.')
  })
  it('says a refusal in plain words and keeps the form', async () => {
    state.answers.set('createInstance', new Error('notification-group.limit-reached'))
    await draw(page())
    await press('System')
    await press('Create group')
    expect(JSON.stringify(state.notices)).toContain('largest number of groups')
    expect(onClose).not.toHaveBeenCalled()
  })
  it('gets the picture of its template by itself, cut in the middle', async () => {
    await draw(page())
    await press('GitHub')
    await press('Create group')
    expect(called('setImage')).toEqual([
      { groupId: 'g-new', artifactId: ID, crop: { x: 0.25, y: 0, size: 1 } },
    ])
    expect(onClose).toHaveBeenCalledOnce()
  })
  it('drops the picture of a template when another one without is tapped', async () => {
    await draw(page())
    await press('GitHub')
    await press('System')
    await press('Create group')
    expect(called('importImageUrl')).toEqual([])
    expect(onClose).toHaveBeenCalledOnce()
  })
  it('that lost its picture says that it exists, tries again, and is not created twice', async () => {
    state.answers.set('importImageUrl', { ok: false, reason: 'url-unreachable' })
    await draw(page())
    await press('GitHub')
    await press('Create group')
    expect(text()).toContain('The group was created, without its image. The hub could not reach')
    expect(onClose).not.toHaveBeenCalled()
    state.answers.clear()
    await press('Retry')
    expect(called('createInstance')).toHaveLength(1)
    expect(called('setImage')).toHaveLength(1)
    expect(onClose).toHaveBeenCalledOnce()
  })
  it('lets the person frame a file they chose, once the group exists', async () => {
    await draw(page())
    await press('System')
    await press('Image')
    await press('Choose an image')
    expect(called('requestImageUpload')).toEqual([])
    expect(text()).toContain('face.png')
    await press('Create group')
    expect(title()).toBe('Frame the image')
    expect(called('requestImageUpload')).toEqual([{ groupId: 'g-new' }])
    expect(called('setImage')).toEqual([])
  })
})

describe('leaving while a picture is on its way', () => {
  const onDone = vi.fn()
  const onLateChange = vi.fn()
  const onBack = vi.fn()
  const IMPORTED = { ok: true, artifact: { id: ID, width: 40, height: 20 } }
  const picture = (centred: boolean): React.ReactElement =>
    React.createElement(GroupImagePage, {
      groupId: 'g1',
      name: 'Backups',
      look: { glyph: null, color: null, imageId: null },
      original: null,
      pending: { kind: 'url', url: 'https://example.com/a.png', centred },
      onDone,
      onLateChange,
      onBack,
    })
  const leave = (): Promise<void> => draw(React.createElement('i'))
  beforeEach(() => {
    for (const spy of [onDone, onLateChange, onBack, onClose, onChanged]) spy.mockReset()
  })

  it('never puts on the group a picture the hub finished reading afterwards', async () => {
    const reading = later<object>()
    state.answers.set('importImageUrl', reading.promise)
    await draw(picture(true))
    await press('Cancel')
    expect(onBack).toHaveBeenCalledOnce()
    await leave()
    await reading.answer(IMPORTED)
    expect(called('setImage')).toEqual([])
    expect(onDone).not.toHaveBeenCalled()
    expect(onLateChange).not.toHaveBeenCalled()
  })
  it('stops the transfer of a file, closes nothing opened since and lets the file go', async () => {
    const sending = later<void>()
    state.transfer = sending.promise
    await draw(page())
    await press('System')
    await press('Image')
    await press('Choose an image')
    await press('Create group')
    expect(state.signals.map((s) => s?.aborted)).toEqual([false])
    await press('Cancel')
    expect(onClose).toHaveBeenCalledOnce()
    await leave()
    expect(state.signals.map((s) => s?.aborted)).toEqual([true])
    expect(state.released).toContain('h1')
    await sending.answer()
    expect(called('setImage')).toEqual([])
    expect(onClose).toHaveBeenCalledOnce()
  })
  it('cannot cancel what is being written, and a page left all the same only reads again', async () => {
    const writing = later<object>()
    state.answers.set('setImage', writing.promise)
    await draw(picture(true))
    await press('Cancel')
    expect(onBack).not.toHaveBeenCalled()
    await leave()
    await writing.answer({ ok: true })
    expect(onDone).not.toHaveBeenCalled()
    expect(onLateChange).toHaveBeenCalledOnce()
  })
  it('closes nothing when a group is created after its form was left', async () => {
    const creating = later<object>()
    state.answers.set('createInstance', creating.promise)
    await draw(page())
    await press('System')
    await press('Create group')
    await leave()
    await creating.answer({ id: 'g-new' })
    expect(onChanged).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('a picked file', () => {
  const BIG = 5 * 1024 * 1024 + 1
  const choose = async (): Promise<void> => {
    await press('Image')
    await press('Choose an image')
  }
  it('is let go when it is forgotten, and when another takes its place', async () => {
    state.picks = [
      { name: 'one.png', size: 1, handle: 'h1' },
      { name: 'two.png', size: 1, handle: 'h2' },
    ]
    await draw(page())
    await choose()
    expect(state.released).toEqual([])
    await choose()
    expect(state.released).toEqual(['h1'])
    await press('Remove')
    expect(state.released).toEqual(['h1', 'h2'])
  })
  it('is let go when the form is left', async () => {
    await draw(page())
    await choose()
    await draw(React.createElement('i'))
    expect(state.released).toEqual(['h1'])
  })
  it('is kept while it can be tried again', async () => {
    state.answers.set('requestImageUpload', { ok: false, reason: 'network' })
    await draw(page())
    await press('System')
    await choose()
    await press('Create group')
    expect(state.released).toEqual([])
    state.answers.clear()
    await press('Retry')
    expect(state.released).toEqual(['h1'])
  })
  it('that is too large is refused before anything is sent, and let go', async () => {
    state.picks = [{ name: 'big.png', size: BIG, handle: 'big' }]
    await draw(page())
    await choose()
    expect(title()).toBe('Group image')
    expect(text()).toContain('The image is too large.')
    expect(state.released).toEqual(['big'])
    await press('Choose an image')
    expect(text()).toContain('face.png')
    expect(text()).not.toContain('too large')
  })
})

describe('sending from outside', () => {
  const onChanged = vi.fn()
  const outside = (hasCode: boolean | null = true): React.ReactElement =>
    React.createElement(GroupOutside, { groupId: 'g1', hasCode, onChanged })
  const shown = (): string | null | undefined =>
    host.querySelector('[data-testid="nc-group-code"]')?.textContent

  it('shows the code only when asked, and hides it when the app is left', async () => {
    await draw(outside())
    expect(host.innerHTML).not.toContain(CODE)
    await press('Show the code')
    expect(shown()).toBe(CODE)
    state.active = false
    await draw(outside())
    expect(host.innerHTML).not.toContain(CODE)
    state.active = true
    await draw(outside())
    expect(host.innerHTML).not.toContain(CODE)
  })
  it('puts the real code in the copied example alone', async () => {
    await draw(outside())
    await press('Show the code')
    expect(host.querySelector('[data-testid="nc-example-text"]')?.textContent).not.toContain(CODE)
    await press('Copy')
    expect(state.copied).toHaveLength(1)
    expect(state.copied[0]).toContain(`"magicCode": "${CODE}"`)
    expect(JSON.stringify(state.notices)).not.toContain(CODE)
    expect(text()).toContain('works only at home')
  })
  it('changes the code after a yes, never shows the new one by itself, and hides the old', async () => {
    await draw(outside())
    await press('Show the code')
    state.agree = false
    await press('Change code')
    expect(called('rotateMagicCode')).toEqual([])
    state.agree = true
    await press('Change code')
    expect(state.confirms).toEqual(['Change the code?', 'Change the code?'])
    expect(called('rotateMagicCode')).toHaveLength(1)
    expect(host.innerHTML).not.toContain(CODE)
  })
  it('turns off after a yes, and then offers to create a code', async () => {
    await draw(outside())
    await press('Turn off')
    expect(state.confirms).toEqual(['Turn off sending from outside?'])
    expect(called('revokeMagicCode')).toHaveLength(1)
    expect(host.querySelector('[data-testid="nc-example-text"]')).toBeNull()
    await press('Create the code')
    expect(called('rotateMagicCode')).toHaveLength(1)
    expect(state.confirms).toHaveLength(1)
  })
  it.each([
    [true],
    [false],
    [null],
  ])('never asks for the code by itself (the hub says %s)', async (hasCode) => {
    await draw(outside(hasCode))
    expect(state.calls).toEqual([])
  })
  it('offers to create a code when the hub says that there is none', async () => {
    await draw(outside(false))
    expect(text()).toContain('has no code')
    onChanged.mockReset()
    await press('Create the code')
    expect(shown()).toMatch(/^•+$/)
    expect(called('revealMagicCode')).toEqual([])
    expect(onChanged).toHaveBeenCalledOnce()
  })
  it('on a hub that does not say, shows the row, and the tap tells whether there is a code', async () => {
    await draw(outside(null))
    expect(shown()).toMatch(/^•+$/)
    expect(text()).not.toMatch(/has no code|Turn off/)
    await press('Show the code')
    expect(shown()).toBe(CODE)
    expect(text()).toContain('Turn off')
    act(() => root.unmount())
    root = createRoot(host)
    state.code = null
    await draw(outside(null))
    await press('Show the code')
    expect(text()).toContain('has no code')
  })
  it('does not say that there is no code when it could not ask', async () => {
    state.answers.set('revealMagicCode', new Error('offline'))
    await draw(outside(null))
    await press('Show the code')
    expect(JSON.stringify(state.notices)).toContain('It did not work')
    expect(text()).not.toContain('has no code')
  })
  it('says what became of the test, and why it was refused', async () => {
    state.answers.set('post', { sent: 1, failed: 0, skipped: 1, pending: 0 })
    await draw(outside())
    await press('Send a test')
    expect(text()).toContain('Delivered to 1 device. 1 device was skipped')
    state.answers.set('post', new Error('notification-group.rate-limited'))
    await press('Send a test')
    expect(text()).toContain('Too many in a short time')
  })
})
