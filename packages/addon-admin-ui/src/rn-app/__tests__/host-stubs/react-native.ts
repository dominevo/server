/** Stands for the host's `react-native` in the specs: DOM elements, enough to read and press the screens. */
import { createElement, type ReactElement, type ReactNode, useEffect } from 'react'
import { host } from './viewer-kit'

interface Props {
  readonly children?: ReactNode
  readonly testID?: string
  readonly style?: unknown
  readonly onPress?: () => void
  readonly onLongPress?: () => void
  readonly disabled?: boolean
  readonly accessibilityRole?: string
  readonly accessibilityLabel?: string
  readonly accessibilityState?: { readonly selected?: boolean; readonly disabled?: boolean }
}

/** The pointer handlers a gesture binds to a box: passed to the element as they are. */
const POINTER = ['onPointerDown', 'onPointerMove', 'onPointerUp', 'onClickCapture'] as const

const flatten = (style: unknown): Readonly<Record<string, unknown>> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : Object(style || {})

const element =
  (tag: string) =>
  (props: Props): ReactElement => {
    const { children, testID, onPress, onLongPress, style } = props
    const handlers = Object.fromEntries(
      POINTER.flatMap((name) => {
        const handler: unknown = Reflect.get(props, name)
        return handler === undefined ? [] : [[name, handler]]
      }),
    )
    const box = flatten(style)
    // There is no layout here: a box says the height a spec gave its test id.
    const height = testID === undefined ? undefined : host.heights.get(testID)
    const width = testID === undefined ? undefined : host.widths.get(testID)
    const onLayout: unknown = Reflect.get(props, 'onLayout')
    useEffect(() => {
      if ((height !== undefined || width !== undefined) && typeof onLayout === 'function') {
        onLayout({ nativeEvent: { layout: { width: width ?? 0, height: height ?? 0 } } })
      }
    }, [height, width])
    return createElement(
      tag,
      {
        'data-box': JSON.stringify({
          width: box['width'],
          height: box['height'],
          minHeight: box['minHeight'],
        }),
        'data-horizontal': Reflect.get(props, 'horizontal'),
        'data-drag': Reflect.get(props, 'data-drag'),
        'data-testid': testID,
        'data-lines': Reflect.get(props, 'numberOfLines'),
        'data-style': testID === undefined ? undefined : JSON.stringify(style),
        role: props.accessibilityRole,
        'data-actions': JSON.stringify(Reflect.get(props, 'accessibilityActions')),
        'aria-label': props.accessibilityLabel,
        'aria-selected': props.accessibilityState?.selected,
        'aria-checked': Reflect.get(Object(props.accessibilityState), 'checked'),
        'aria-disabled': props.accessibilityState?.disabled,
        'aria-expanded': Reflect.get(Object(props.accessibilityState), 'expanded'),
        disabled: props.disabled,
        onClick: onPress,
        onContextMenu: onLongPress,
        // A finger down and up, and a finger that slid off the key.
        onPointerDown: Reflect.get(props, 'onPressIn'),
        onPointerUp: Reflect.get(props, 'onPressOut'),
        onPointerLeave: Reflect.get(props, 'onPressOut'),
        ...handlers,
      },
      children,
    )
  }

export const View = element('div')
export const Text = element('span')
export const Pressable = element('button')
export const ScrollView = element('div')
export const Image = ({
  source,
  onError,
}: {
  source: { uri: string; headers?: Readonly<Record<string, string>> }
  onError?: () => void
}): ReactElement =>
  createElement('img', {
    src: source.uri,
    alt: '',
    'data-testid': 'image',
    'data-uri': source.uri,
    'data-headers': JSON.stringify(source.headers),
    onError,
  })
export const ActivityIndicator = (): ReactElement => createElement('div', { role: 'progressbar' })
export const StyleSheet = { create: <T>(styles: T): T => styles }
const appStateListeners = new Set<(state: string) => void>()

export const AppState = {
  addEventListener: (_type: 'change', listener: (state: string) => void) => {
    appStateListeners.add(listener)
    return { remove: () => void appStateListeners.delete(listener) }
  },
}

/** What iOS says of the app: `active`, `inactive` or `background`. */
export function fireAppState(state: string): void {
  for (const listener of appStateListeners) listener(state)
}

export const useWindowDimensions = (): { width: number; height: number; fontScale: number } => ({
  width: 390,
  height: 844,
  fontScale: 1,
})
