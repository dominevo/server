// @vitest-environment jsdom
/** Every rule editor says, where the app asks before a link moves it, whether its draft may be dropped. */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TabGuard, TabGuardRef } from '../nc-tab-guard.js'

const host = vi.hoisted(() => ({ dirty: false, asked: [] as string[], answer: false }))

vi.mock('@dominevo/viewer-kit', () => {
  const nothing = (): null => null
  const known: Readonly<Record<string, unknown>> = {
    useKitTheme: () => ({ colors: {} }),
    useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
    useConfirm: () => async (question: { readonly title: string }) => {
      host.asked.push(question.title)
      return host.answer
    },
  }
  return new Proxy(known, {
    get: (all, name) =>
      typeof name === 'string' && !(name in all) && name !== 'then'
        ? nothing
        : Reflect.get(all, name),
    has: () => true,
  })
})
vi.mock('../use-nc-t.js', () => ({ useNcT: () => (key: string) => key }))
vi.mock('../editor/use-rule-draft.js', () => ({
  useRuleDraft: () => ({
    status: 'loading',
    rule: null,
    draft: { ai: null, form: { name: host.dirty ? 'new' : 'old' }, baseline: { name: 'old' } },
  }),
}))
vi.mock('../editor/editor-data.js', () => ({
  useNcTargets: () => ({ data: [] }),
  useNcConditionCatalog: () => ({ data: [] }),
  useNcConditionTaxonomy: () => ({ data: undefined }),
}))

const guard: TabGuardRef = { current: null }
let root: Root
const draw = async (body: React.ReactNode): Promise<void> => {
  const { NcTabGuardContext } = await import('../NcUi.js')
  await act(async () =>
    root.render(React.createElement(NcTabGuardContext.Provider, { value: guard }, body)),
  )
}
const ask: TabGuard = async () => {
  if (guard.current === null) throw new Error('no guard is registered')
  return guard.current()
}
const nothing = (): void => undefined

const editors: Readonly<Record<string, () => Promise<React.ReactNode>>> = {
  'the event rule editor': async () => {
    const { RuleEditorScreen } = await import('../editor/RuleEditorScreen.js')
    return React.createElement(RuleEditorScreen, {
      ruleId: 'r1',
      onClose: nothing,
      onSaved: nothing,
    })
  },
  'the frame of the timelapse and digest editors': async () => {
    const { FamilyEditorFrame } = await import('../editor/FamilyEditorFrame.js')
    return React.createElement(FamilyEditorFrame, {
      title: 'x',
      testID: 'x',
      readOnly: false,
      dirty: host.dirty,
      saving: false,
      isNew: false,
      saveBlock: undefined,
      error: null,
      onSave: nothing,
      onClose: nothing,
      children: null,
    })
  },
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(host, { dirty: false, asked: [], answer: false })
  root = createRoot(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})

describe.each(Object.entries(editors))('%s', (_name, editor) => {
  it('may be left without a question while nothing is unsaved', async () => {
    await draw(await editor())
    expect(await ask()).toBe(true)
    expect(host.asked).toEqual([])
  })

  it('asks with its own words once something is, and gives the answer', async () => {
    await draw(await editor())
    host.dirty = true
    await draw(await editor())
    expect(await ask()).toBe(false)
    host.answer = true
    expect(await ask()).toBe(true)
    expect(host.asked).toEqual(Array(2).fill('v2.nc.rules.editor.unsaved.title'))
  })

  it('has no say once it is closed', async () => {
    await draw(await editor())
    await draw(null)
    expect(guard.current).toBeNull()
  })
})
