/**
 * The slice of react-native the plugin's specs read: `Platform` for the pure modules, and plain DOM
 * stand-ins for the components so a screen can be mounted under jsdom (the host provides the real one).
 */
import { createElement, useEffect, useImperativeHandle, type ReactNode, type Ref } from 'react'
import { fakeHost, type PanConfig } from './fake-host.js'

export const Platform = { OS: 'ios' as string }

/** Android's hardware Back: the latest listener is asked first, and `true` keeps the rest out. */
export const backListeners: (() => boolean)[] = []
export const BackHandler = {
  addEventListener: (
    _event: 'hardwareBackPress',
    listener: () => boolean,
  ): { readonly remove: () => void } => {
    backListeners.push(listener)
    return {
      remove: () => {
        const at = backListeners.indexOf(listener)
        if (at >= 0) backListeners.splice(at, 1)
      },
    }
  },
}

interface BoxProps {
  readonly children?: ReactNode
  readonly testID?: string
  readonly accessibilityLabel?: string
  readonly accessibilityRole?: string
  readonly contentContainerStyle?: unknown
  readonly scrollEnabled?: boolean
  /** How many lines a text may take before it is cut, so a spec can read what is allowed to wrap. */
  readonly numberOfLines?: number
  readonly onTouchStart?: () => void
  readonly onTouchMove?: () => void
  readonly hidden?: boolean
  readonly pointerEvents?: string
}

function box(tag: string) {
  return (p: BoxProps): ReturnType<typeof createElement> =>
    createElement(
      tag,
      {
        'data-testid': p.testID,
        'aria-label': p.accessibilityLabel,
        role: p.accessibilityRole,
        'data-lines': p.numberOfLines,
        'data-pointer-events': p.pointerEvents,
        onTouchStart: p.onTouchStart,
        onTouchMove: p.onTouchMove,
        ...(p.hidden === true ? { style: { display: 'none' } } : {}),
      },
      p.children,
    )
}

interface LaidOutProps extends BoxProps {
  readonly style?: unknown
  readonly onLayout?: (event: {
    readonly nativeEvent: {
      readonly layout: { readonly x: number; readonly width: number; readonly height: number }
    }
  }) => void
}

/** Nothing is laid out under jsdom: a spec that needs a measured view gives it a height here. */
export const viewLayout = { height: 0 }
/** Where a view or a row stands, by its test id, for a spec that needs it placed. */
export const placedAt = new Map<string, { readonly x: number; readonly width: number }>()
/** Where a measured view stands on the page, by its test id: what its `measure` answers. */
export const measuredAt = new Map<string, { readonly pageY: number; readonly height: number }>()
/** Every place a sideways row was asked to scroll to, in order. */
export const rowScrolls: { readonly x: number; readonly animated: boolean }[] = []

function usePlaced(p: LaidOutProps): void {
  const place = p.testID === undefined ? undefined : placedAt.get(p.testID)
  useEffect(() => {
    if (place !== undefined) p.onLayout?.({ nativeEvent: { layout: { ...place, height: 1 } } })
    // a layout is told again when the place changes, not at every render
  }, [place])
}

const DivBox = box('div')
/** `display: none` anywhere in the style: such a view is mounted and not on screen, here as there. */
function isHidden(style: unknown): boolean {
  if (Array.isArray(style)) return style.some(isHidden)
  return typeof style === 'object' && style !== null && Reflect.get(style, 'display') === 'none'
}
type Measured = (
  x: number,
  y: number,
  width: number,
  height: number,
  pageX: number,
  pageY: number,
) => void
export function View(
  p: LaidOutProps & { readonly ref?: Ref<{ measure: (done: Measured) => void }> },
): ReturnType<typeof createElement> {
  const { onLayout } = p
  usePlaced(p)
  useImperativeHandle(
    p.ref,
    () => ({
      measure: (done) => {
        const at = p.testID === undefined ? undefined : measuredAt.get(p.testID)
        if (at !== undefined) done(0, 0, 0, at.height, 0, at.pageY)
      },
    }),
    [p.testID],
  )
  useEffect(() => {
    if (viewLayout.height === 0) return
    onLayout?.({
      nativeEvent: {
        layout: { x: 0, width: windowSize.width, height: viewLayout.height },
      },
    })
    // once, as the first layout is: a spec's callback is a new function on every render
  }, [])
  return createElement(DivBox, { ...p, hidden: isHidden(p.style) })
}
export const Text = box('span')
export const ActivityIndicator = (): ReturnType<typeof createElement> =>
  createElement('i', { 'data-spinner': true })
/** The scroller's content padding, flattened, so a spec can read what the page pads its end by. */
function paddingBottomOf(style: unknown): number | undefined {
  if (Array.isArray(style)) {
    return style.reduce<number | undefined>((acc, s) => paddingBottomOf(s) ?? acc, undefined)
  }
  if (typeof style === 'object' && style !== null && 'paddingBottom' in style) {
    const v = (style as { readonly paddingBottom?: unknown }).paddingBottom
    return typeof v === 'number' ? v : undefined
  }
  return undefined
}
export function ScrollView(
  p: LaidOutProps & {
    readonly ref?: Ref<{ scrollTo: (to: { x: number; animated: boolean }) => void }>
  },
): ReturnType<typeof createElement> {
  usePlaced(p)
  useImperativeHandle(p.ref, () => ({ scrollTo: (to) => void rowScrolls.push(to) }), [])
  return createElement(
    'div',
    {
      'data-testid': p.testID,
      'data-padding-bottom': paddingBottomOf(p.contentContainerStyle),
      'data-scroll': p.scrollEnabled === false ? 'off' : 'on',
    },
    p.children,
  )
}

/** How far from the page's foot a floating control sits, so a spec can read what it clears. */
function bottomOf(style: unknown): number | undefined {
  if (Array.isArray(style)) {
    return style.reduce<number | undefined>((acc, s) => bottomOf(s) ?? acc, undefined)
  }
  if (typeof style !== 'object' || style === null) return undefined
  const v: unknown = Reflect.get(style, 'bottom')
  return typeof v === 'number' ? v : undefined
}

interface PressableAction {
  readonly name: string
  readonly label?: string
}
interface PressableProps extends BoxProps {
  readonly onPress?: () => void
  /** A long press has no DOM event: a spec drives it with `longPress(element)`. */
  readonly onLongPress?: () => void
  /** The browser's own event: the secondary click and the keyboard's menu key. */
  readonly onContextMenu?: (e: { readonly preventDefault: () => void }) => void
  readonly accessibilityActions?: readonly PressableAction[]
  /** What a screen reader runs: a spec drives it with `accessibilityAction(element, name)`. */
  readonly onAccessibilityAction?: (e: {
    readonly nativeEvent: { readonly actionName: string }
  }) => void
  readonly accessibilityState?: { readonly selected?: boolean; readonly busy?: boolean }
  readonly disabled?: boolean
  readonly style?: unknown
}

/** What each rendered pressable was given, for the gestures the DOM has no event for. */
const pressables = new WeakMap<Element, PressableProps>()

/** A long press on a rendered pressable (touch). */
export function longPress(element: Element): void {
  pressables.get(element)?.onLongPress?.()
}

/** The accessibility actions a rendered pressable offers a screen reader. */
export function accessibilityActionsOf(element: Element): readonly PressableAction[] {
  return pressables.get(element)?.accessibilityActions ?? []
}

/** A screen reader running one of a pressable's accessibility actions. */
export function accessibilityAction(element: Element, actionName: string): void {
  pressables.get(element)?.onAccessibilityAction?.({ nativeEvent: { actionName } })
}

export function Pressable(p: PressableProps): ReturnType<typeof createElement> {
  return createElement(
    'button',
    {
      type: 'button',
      ref: (element: Element | null) => {
        if (element !== null) pressables.set(element, p)
      },
      'data-testid': p.testID,
      'aria-label': p.accessibilityLabel,
      'data-role': p.accessibilityRole,
      'data-selected': p.accessibilityState?.selected,
      'aria-busy': p.accessibilityState?.busy,
      'data-bottom': bottomOf(p.style),
      disabled: p.disabled === true,
      onClick: () => p.onPress?.(),
      onContextMenu: p.onContextMenu,
    },
    p.children,
  )
}

interface TextInputProps extends BoxProps {
  readonly value?: string
  readonly onChangeText?: (text: string) => void
  readonly maxLength?: number
}
export function TextInput(p: TextInputProps): ReturnType<typeof createElement> {
  return createElement('input', {
    'data-testid': p.testID,
    'aria-label': p.accessibilityLabel,
    value: p.value ?? '',
    maxLength: p.maxLength,
    onChange: (e: { target: { value: string } }) => p.onChangeText?.(e.target.value),
  })
}

interface FlatListProps<T> {
  readonly data?: readonly T[] | null
  readonly renderItem: (info: { item: T; index: number }) => ReactNode
  readonly keyExtractor?: (item: T, index: number) => string
  readonly ListHeaderComponent?: ReactNode
  readonly ListFooterComponent?: ReactNode
  readonly ListEmptyComponent?: ReactNode
  readonly onEndReached?: () => void
  readonly testID?: string
  readonly style?: unknown
  readonly ref?: Ref<FlatListScroller>
}

interface FlatListScroller {
  readonly scrollToOffset: (options: {
    readonly offset: number
    readonly animated?: boolean
  }) => void
  readonly scrollToIndex: (options: { readonly index: number }) => void
}

/** One call a screen made to move a list, by the list's testID. */
export interface ListScroll {
  readonly list: string | undefined
  readonly offset: number
  readonly animated: boolean | undefined
}

/** Every `scrollToOffset` the screens asked of a list, in order; a spec empties it before it looks. */
export const listScrolls: ListScroll[] = []

/** Every `scrollToIndex` the screens asked of a list, in order; a spec empties it before it looks. */
export const listIndexScrolls: { readonly list: string | undefined; readonly index: number }[] = []

/** What the list leaves free under itself, so a spec can read what it does not scroll beneath. */
function marginBottomOf(style: unknown): number | undefined {
  if (typeof style !== 'object' || style === null) return undefined
  const v: unknown = Reflect.get(style, 'marginBottom')
  return typeof v === 'number' ? v : undefined
}
export function FlatList<T>(p: FlatListProps<T>): ReturnType<typeof createElement> {
  const items = p.data ?? []
  useImperativeHandle(
    p.ref,
    () => ({
      scrollToOffset: ({ offset, animated }) => {
        listScrolls.push({ list: p.testID, offset, animated })
      },
      scrollToIndex: ({ index }) => {
        listIndexScrolls.push({ list: p.testID, index })
      },
    }),
    [p.testID],
  )
  return createElement(
    'div',
    { 'data-testid': p.testID, 'data-margin-bottom': marginBottomOf(p.style) },
    p.ListHeaderComponent,
    // The stand-in scrolls nothing: a spec reaches the end of the list by pressing this.
    p.onEndReached !== undefined
      ? createElement('button', {
          key: 'end',
          type: 'button',
          'data-testid': `${p.testID ?? 'list'}-end`,
          onClick: p.onEndReached,
        })
      : null,
    items.length === 0
      ? p.ListEmptyComponent
      : items.map((item, index) =>
          createElement(
            'div',
            { key: p.keyExtractor?.(item, index) ?? index },
            p.renderItem({ item, index }),
          ),
        ),
    p.ListFooterComponent,
  )
}

export const StyleSheet = {
  create: <T>(styles: T): T => styles,
  flatten: (style: unknown): unknown => style,
  absoluteFill: {},
  absoluteFillObject: {},
  hairlineWidth: 1,
}

/** The window the specs run in: a phone unless a spec widens it (and puts it back). */
export const windowSize = { width: 390, height: 844, fontScale: 1 }

export const useWindowDimensions = (): {
  width: number
  height: number
  scale: number
  fontScale: number
} => ({
  width: windowSize.width,
  height: windowSize.height,
  scale: 3,
  fontScale: windowSize.fontScale,
})
export const Dimensions = {
  get: () => ({ width: 390, height: 844, scale: 3 }),
}
/** Who listens to the app going in and out of sight; a spec calls them with the new state. */
export const appStateListeners = new Set<(state: string) => void>()
export const AppState = {
  currentState: 'active',
  addEventListener: (_type: string, listener: (state: string) => void): { remove: () => void } => {
    appStateListeners.add(listener)
    return { remove: () => void appStateListeners.delete(listener) }
  },
}
/** The stand-in runs no gesture: it keeps what the screen asked for, so a spec can play one. */
export const PanResponder = {
  create: (config: PanConfig = {}): { panHandlers: Record<string, never> } => {
    fakeHost.panResponders.push(config)
    return { panHandlers: {} }
  },
}

/** Records what a spec asked the platform to open. */
export interface LinkingStub {
  readonly opened: string[]
  readonly openURL: (url: string) => Promise<void>
}

export const Linking: LinkingStub = {
  opened: [],
  openURL: async (url: string): Promise<void> => {
    Linking.opened.push(url)
  },
}
