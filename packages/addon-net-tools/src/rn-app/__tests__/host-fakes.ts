/**
 * The host as a spec that draws the app needs it: `react-native` as plain elements, and a kit whose pieces do
 * nothing. A spec replaces the pieces it looks at. `DRAWN` keeps the last props a piece was drawn with.
 */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'

type Props = Readonly<Record<string, unknown>> & { readonly children?: React.ReactNode }

export const DRAWN = new Map<string, Props>()
/** A piece that draws its children and remembers its props. */
export const piece =
  (name: string) =>
  (props: Props): React.JSX.Element => {
    DRAWN.set(name, props)
    const inside = typeof props.children === 'function' ? null : props.children
    return React.createElement('div', { 'data-piece': name }, inside)
  }

/** Calls a handler a piece was drawn with. */
export function press(name: string, handler: string, ...args: readonly unknown[]): void {
  const found = DRAWN.get(name)?.[handler]
  if (typeof found !== 'function') throw new Error(`${name} has no ${handler}`)
  act(() => {
    Reflect.apply(found, undefined, [...args])
  })
}

const appListeners = new Set<(state: string) => void>()
export function appGoes(state: 'active' | 'background'): void {
  act(() => {
    for (const listener of appListeners) listener(state)
  })
}

export const nativeFake = {
  View: piece('View'),
  Text: piece('Text'),
  Pressable: piece('Pressable'),
  ScrollView: piece('ScrollView'),
  TextInput: piece('TextInput'),
  Platform: { OS: 'ios' },
  AppState: {
    addEventListener: (_type: string, listener: (state: string) => void) => {
      appListeners.add(listener)
      return { remove: () => appListeners.delete(listener) }
    },
  },
  StyleSheet: { create: <T>(sheet: T): T => sheet, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 1440, height: 900 }),
}

/** What the person answers to a question; `asked` counts them. */
export const PERSON = { answer: true, asked: vi.fn() }
export const FRAME = { active: true }

const nothing = (): null => null
const confirm = (question: unknown): Promise<boolean> => {
  PERSON.asked(question)
  return Promise.resolve(PERSON.answer)
}
const hubUrl = (path: string): string => `https://hub.example.com${path}`
const headers = (): Readonly<Record<string, string>> => ({ authorization: 'Bearer t' })
const share = { share: () => Promise.resolve('failed') }
export const DOWNLOADS = vi.fn((file: unknown) => Promise.resolve(file !== null))
const theme = { colors: {} }

/** Everything the file screens look for in an up-to-date viewer. */
export const kitFake = {
  KIT_WIDE_BREAKPOINT: 720,
  MODAL_DISMISS_SETTLE_MS: 0,
  ActionSheet: piece('ActionSheet'),
  AppSections: piece('AppSections'),
  DataList: piece('DataList'),
  DataListRow: piece('DataListRow'),
  EmptyState: piece('EmptyState'),
  ErrorState: piece('ErrorState'),
  Icon: nothing,
  KitDropZone: undefined,
  KitPdfView: piece('KitPdfView'),
  KitScreenScroll: piece('KitScreenScroll'),
  LogView: piece('LogView'),
  MediaViewer: piece('MediaViewer'),
  MenuRow: nothing,
  ProgressStrip: () => null,
  SaveDiscardBar: piece('SaveDiscardBar'),
  ScreenToolbar: piece('ScreenToolbar'),
  Section: piece('Section'),
  SegmentedTabs: piece('SegmentedTabs'),
  SheetHeader: nothing,
  SheetIconButton: () => null,
  SheetModal: piece('SheetModal'),
  SkeletonBox: nothing,
  logger: { warn: () => undefined },
  plainLogLines: (text: string) => text.split('\n').map((line, id) => ({ id, text: line })),
  appendLogText: (lines: readonly unknown[]) => lines,
  prependLogText: (lines: readonly unknown[]) => lines,
  useAuthHeaders: () => headers,
  useConfirm: () => confirm,
  useHostBack: () => undefined,
  useHubUrl: () => hubUrl,
  useKitFrameActive: () => FRAME.active,
  useKitKeepFrame: () => undefined,
  useKitShareMedia: () => share,
  useKitStorage: () => STORAGE,
  useKitTheme: () => theme,
  useMediaDownload: () => DOWNLOADS,
  useNotice: () => () => undefined,
}
/** Not ready unless a spec says so. */
export const STORAGE = {
  ready: false,
  getItem: () => Promise.resolve(null),
  setItem: () => Promise.resolve(),
}

export interface Drawing {
  readonly redraw: () => void
  readonly close: () => void
}

export function draw(make: () => React.ReactNode): Drawing {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  DRAWN.clear()
  const root = createRoot(document.createElement('div'))
  const redraw = (): void => act(() => root.render(make()))
  redraw()
  return { redraw, close: () => act(() => root.unmount()) }
}

/** Lets every answer that is ready arrive. */
export const settle = (): Promise<void> =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 0))
  })
