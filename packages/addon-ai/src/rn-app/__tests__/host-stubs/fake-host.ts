/**
 * A fake host for mounting the Chat app in jsdom: the react-native primitives as DOM nodes, the kit's pieces as plain
 * boxes, and an assistant a spec steers (`host.engine`). It keeps what the specs read: what a press does, that a
 * disabled control does not answer, what is announced, and the key events of the field.
 */
import type { KitTextVars } from '@dominevo/viewer-kit'
import type { ReactNode, Ref } from 'react'
import { createElement, useImperativeHandle, useMemo, useRef, useSyncExternalStore } from 'react'
import { FakeEngine } from './fake-engine.js'

interface Common {
  readonly children?: ReactNode
  readonly testID?: string
}

export interface FakeHost {
  engine: FakeEngine
  settingsOpened: number
  copied: string[]
  /** What the person says when asked. */
  sure: boolean
  confirms: number
  /** Each `scrollToEnd` of the conversation. */
  toEnd: number
  /** Each `scrollTo` of the conversation. */
  scrolledTo: number[]
  /** What the system does with a `scrollTo`. */
  onScrollTo: (y: number) => void
  /** Where a view begins in the window, as laid out now. */
  top: (view: Element) => number
  /** Who is signed in; `null` = nobody, or not known yet. */
  person: string | null
  /** When a closing sheet is gone. */
  settled: Promise<void>
  /** How often each piece with a testID was drawn. */
  drawn: Record<string, number>
  /** The conversation's scroller, as the system calls it. */
  scroll: ScrollCalls
  /** The keyboard's events, by name. */
  keyboard: Map<string, (event: KeyboardFrame) => void>
}

interface KeyboardFrame {
  readonly endCoordinates: { readonly screenY: number }
}
interface ScrollCalls {
  readonly maintainVisibleContentPosition?: { readonly minIndexForVisible: number }
  readonly onScroll?: (event: unknown) => void
  readonly onContentSizeChange?: () => void
  readonly onLayout?: () => void
}

const blank = (): FakeHost => ({
  engine: new FakeEngine(),
  settingsOpened: 0,
  copied: [],
  sure: true,
  confirms: 0,
  toEnd: 0,
  scrolledTo: [],
  onScrollTo: () => undefined,
  top: () => 0,
  person: 'anna',
  settled: Promise.resolve(),
  drawn: {},
  scroll: {},
  keyboard: new Map(),
})
export const host: FakeHost = blank()

const listeners = new Set<() => void>()
let revision = 0

/** The kit says its answers may have changed. */
export function bump(): void {
  revision += 1
  listeners.forEach((listener) => listener())
}

export function resetHost(): void {
  Object.assign(host, blank())
  reactNative.Platform.OS = 'web'
  bump()
}

// react-native -------------------------------------------------------------------------------------------------------

interface BoxProps extends Common {
  readonly accessibilityLabel?: string
  readonly onPress?: () => void
  readonly onLongPress?: () => void
  readonly disabled?: boolean
  readonly 'aria-live'?: 'polite' | 'assertive' | 'off'
  readonly 'aria-busy'?: boolean
  readonly 'aria-hidden'?: boolean
  readonly style?: unknown
  readonly ref?: Ref<{
    measureInWindow: (tell: Measured) => void
    getBoundingClientRect: () => { readonly top: number }
  }>
}

type Measured = (x: number, y: number, width: number, height: number) => void
/** Every view fills the window. */
const WINDOW = { width: 390, height: 844 }

/** The last `paddingBottom` of a style, as react-native reads a list of them. */
function bottomOf(style: unknown): number | undefined {
  if (Array.isArray(style)) return style.map(bottomOf).findLast((value) => value !== undefined)
  if (typeof style !== 'object' || style === null || !('paddingBottom' in style)) return undefined
  return typeof style.paddingBottom === 'number' ? style.paddingBottom : undefined
}

const box =
  (tag: string) =>
  (props: BoxProps): ReactNode => {
    const live = props.disabled !== true
    const { testID, ref } = props
    if (testID !== undefined) host.drawn[testID] = (host.drawn[testID] ?? 0) + 1
    const element = useRef<Element | null>(null)
    useImperativeHandle(
      ref,
      () => ({
        measureInWindow: (tell) => tell(0, 0, WINDOW.width, WINDOW.height),
        getBoundingClientRect: () => ({
          top: element.current === null ? 0 : host.top(element.current),
        }),
      }),
      [],
    )
    return createElement(
      tag,
      {
        ref: element,
        'data-testid': testID,
        'data-padding-bottom': bottomOf(props.style),
        'aria-label': props.accessibilityLabel,
        'aria-live': props['aria-live'],
        'aria-busy': props['aria-busy'],
        'aria-hidden': props['aria-hidden'],
        'aria-disabled': live ? undefined : true,
        onClick: live ? props.onPress : undefined,
        // The long press of a finger, as the browser's own.
        onContextMenu: live ? props.onLongPress : undefined,
      },
      props.children,
    )
  }

interface InputProps {
  readonly testID?: string
  readonly value?: string
  readonly placeholder?: string
  readonly onChangeText?: (text: string) => void
  readonly onKeyPress?: (event: unknown) => void
  readonly ref?: Ref<{ focus: () => void }>
}

function TextInput({
  testID,
  value,
  placeholder,
  onChangeText,
  onKeyPress,
}: InputProps): ReactNode {
  return createElement('textarea', {
    'data-testid': testID,
    value,
    placeholder,
    onChange: (event: { readonly target: { readonly value: string } }) =>
      onChangeText?.(event.target.value),
    onKeyDown: onKeyPress,
  })
}

interface ScrollProps extends Common, ScrollCalls {
  readonly ref?: Ref<{ scrollToEnd: () => void; scrollTo: (to: { readonly y: number }) => void }>
}

function Scroll({ children, testID, ref, ...calls }: ScrollProps): ReactNode {
  host.scroll = calls
  useImperativeHandle(
    ref,
    () => ({
      scrollToEnd: () => void (host.toEnd += 1),
      scrollTo: ({ y }) => {
        host.scrolledTo.push(y)
        host.onScrollTo(y)
      },
    }),
    [],
  )
  return createElement('div', { 'data-testid': testID }, children)
}

export const reactNative = {
  View: box('div'),
  Text: box('span'),
  Pressable: box('div'),
  TextInput,
  StyleSheet: { create: <T>(styles: T): T => styles },
  Platform: { OS: 'web' },
  AccessibilityInfo: { announceForAccessibility: (): void => undefined },
  Keyboard: {
    addListener: (name: string, listener: (event: KeyboardFrame) => void) => {
      host.keyboard.set(name, listener)
      return { remove: () => void host.keyboard.delete(name) }
    },
  },
  useWindowDimensions: () => WINDOW,
}

// the kit ------------------------------------------------------------------------------------------------------------

type Catalog = Readonly<Record<string, string>>

function lookUp(catalog: Catalog, key: string, vars: KitTextVars = {}): string {
  const plural = `${key}_${vars.count === 1 ? 'one' : 'other'}`
  const found = catalog[key] ?? catalog[plural] ?? key
  return found.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(vars[name] ?? ''))
}

const colors: Readonly<Record<string, string>> = new Proxy({}, { get: () => 'gray' })

interface Action {
  readonly id: string
  readonly label: string
  readonly onPress: () => void
}

const button = ({ id, label, onPress }: Action): ReactNode =>
  createElement(
    'button',
    { key: id, type: 'button', 'data-testid': `action-${id}`, onClick: onPress },
    label,
  )

export const kit = {
  useKitTheme: () => ({ mode: 'dark', colors }),
  useKitLanguage: () => ({ preference: 'it', resolved: 'it' }),
  useDateLocale: () => 'it-IT',
  useKitCatalog:
    (catalogs: Readonly<Record<string, Catalog>>) =>
    (key: string, vars?: KitTextVars): string =>
      lookUp(catalogs.it ?? {}, key, vars),
  useKitClipboard: () => ({
    copy: (text: string) => {
      host.copied.push(text)
      return Promise.resolve(true)
    },
  }),
  useConfirm: () => () => {
    host.confirms += 1
    return Promise.resolve(host.sure)
  },
  useNotice: () => () => undefined,
  useKitAi: () => {
    useSyncExternalStore(
      (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      () => revision,
    )
    const { engine } = host
    return {
      availability: engine.availability,
      requestConsent: engine.requestConsent,
      chat: engine.chat,
      openSettings: () => void (host.settingsOpened += 1),
    }
  },
  // As the kit does: another object for another person, not ready while nobody is known.
  useKitStorage: () => {
    const { person } = host
    return useMemo(() => ({ ready: person !== null }), [person])
  },
  waitMs: () => host.settled,
  MODAL_DISMISS_SETTLE_MS: 450,
  SCREEN_GUTTER: 16,
  CONTROL: { sm: 28, md: 34, lg: 44 },
  ICON: { sm: 14, md: 16, lg: 18 },
  Icon: ({ name }: { readonly name: string }): ReactNode =>
    createElement('i', { 'data-icon': name }),
  SkeletonBox: (): ReactNode => createElement('i', { 'data-skeleton': true }),
  KitScreenScroll: Scroll,
  ScreenToolbar: (props: { readonly title: string; readonly actions: readonly Action[] }) =>
    createElement(
      'header',
      null,
      createElement('h1', null, props.title),
      props.actions.map(button),
    ),
  ActionSheet: (props: { readonly visible: boolean; readonly actions: readonly Action[] }) =>
    props.visible
      ? createElement('div', { 'data-testid': 'sheet' }, props.actions.map(button))
      : null,
}
