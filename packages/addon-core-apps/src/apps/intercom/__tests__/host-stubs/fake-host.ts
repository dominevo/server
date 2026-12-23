/**
 * A fake host for mounting the Intercom page in jsdom: the react-native primitives as DOM nodes and the kit's pieces over
 * a walkie a spec steers (`host.walkie`). It is a stand-in for what the real viewer provides, not a copy of it: it draws
 * no styling, but it keeps what the page's specs read, namely the press going DOWN and UP on a control, a disabled
 * control that does not answer, and the host screen a button opens.
 */

import type { KitWalkie, KitWalkieTarget } from '@dominevo/viewer-kit'
import type { ReactNode } from 'react'
import { createElement, useSyncExternalStore } from 'react'
import en from '../../../../../i18n/en.json'

interface Children {
  readonly children?: ReactNode
}
type Style = unknown

/** What a spec steers, and what the page asked of the host. */
export interface FakeHost {
  walkie: KitWalkie
  calls: string[]
  hostScreens: string[]
}

export const IDLE: KitWalkie['talk'] = { phase: 'idle' }

export function target(
  key: string,
  name: string,
  patch: Partial<KitWalkieTarget> = {},
): KitWalkieTarget {
  return {
    key,
    kind: key.startsWith('group:') ? 'group' : 'device',
    name,
    ownerName: null,
    state: 'ready',
    talkable: true,
    ...patch,
  }
}

export function walkieOf(patch: Partial<KitWalkie> = {}): KitWalkie {
  return {
    support: { status: 'supported' },
    registration: 'registered',
    targets: { status: 'answered', groups: [], devices: [] },
    doNotDisturb: false,
    canBeCalled: true,
    talk: IDLE,
    press: (key) => void host.calls.push(`press:${key}`),
    release: () => void host.calls.push('release'),
    dismissRefusal: () => void host.calls.push('dismiss'),
    setDoNotDisturb: (enabled) => void host.calls.push(`dnd:${String(enabled)}`),
    refresh: () => void host.calls.push('refresh'),
    ...patch,
  }
}

export const host: FakeHost = { walkie: walkieOf(), calls: [], hostScreens: [] }

const listeners = new Set<() => void>()
let version = 0

export function resetHost(): void {
  host.calls = []
  host.hostScreens = []
  host.walkie = walkieOf()
  bump()
}

/** Replace the walkie's state and re-render, as the host does when the engine moves. */
export function setWalkie(patch: Partial<KitWalkie>): void {
  host.walkie = walkieOf(patch)
  bump()
}

function bump(): void {
  version += 1
  listeners.forEach((listener) => listener())
}

function useHostVersion(): void {
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => version,
  )
}

// react-native -------------------------------------------------------------------------------------------------------

interface PressProps extends Children {
  readonly onPressIn?: () => void
  readonly onPressOut?: () => void
  readonly disabled?: boolean
  readonly testID?: string
  readonly accessibilityLabel?: string
  readonly style?: Style
}

/** `mouseDown` is the finger going down, `mouseUp` it lifting; a disabled control answers neither. */
function Pressable({
  children,
  onPressIn,
  onPressOut,
  disabled,
  testID,
  accessibilityLabel,
}: PressProps): ReactNode {
  const live = disabled !== true
  return createElement(
    'div',
    {
      role: 'button',
      tabIndex: 0,
      'data-testid': testID,
      'aria-label': accessibilityLabel,
      'aria-disabled': live ? undefined : 'true',
      onMouseDown: live ? onPressIn : undefined,
      onMouseUp: live ? onPressOut : undefined,
    },
    children,
  )
}

const plain =
  (tag: string) =>
  ({
    children,
    testID,
  }: Children & {
    readonly testID?: string
    readonly style?: Style
    readonly pointerEvents?: string
  }): ReactNode =>
    createElement(tag, { 'data-testid': testID }, children)

export const reactNative = {
  View: plain('div'),
  Text: plain('span'),
  ActivityIndicator: (): ReactNode => createElement('i', { 'data-testid': 'spinner' }),
  Pressable,
  StyleSheet: { create: <T>(styles: T): T => styles },
  Platform: { OS: 'ios' },
}

// the kit ------------------------------------------------------------------------------------------------------------

const colorProxy: Record<string, string> = new Proxy({}, { get: () => '#202020' })
const interpolate = (text: string, vars?: Record<string, string | number>): string =>
  text.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(vars?.[name] ?? ''))

interface RowLike {
  readonly label: string
  readonly description?: string
  readonly value?: string
  readonly icon?: string
  readonly onPress?: () => void
  readonly right?: ReactNode
  readonly disabled?: boolean
  readonly danger?: boolean
  readonly testID?: string
}

interface EmptyLike {
  readonly title: string
  readonly body?: string
  readonly icon?: string
  readonly tone?: string
  readonly testID?: string
  readonly action?: { readonly label: string; readonly onPress: () => void }
}

const Click = ({
  onPress,
  disabled,
  testID,
  children,
}: {
  readonly onPress?: () => void
  readonly disabled?: boolean
  readonly testID?: string
} & Children): ReactNode =>
  createElement(
    'div',
    {
      role: 'button',
      'data-testid': testID,
      'aria-disabled': disabled === true ? 'true' : undefined,
      onClick: disabled === true ? undefined : onPress,
    },
    children,
  )

export const kit = {
  useKitTheme: () => ({ colors: colorProxy }),
  useKitCatalog:
    (catalogs: { readonly en: Readonly<Record<string, string>> }) =>
    (key: string, vars?: Record<string, string | number>): string =>
      interpolate(catalogs.en[key] ?? key, vars),
  useKitWalkie: (): KitWalkie => {
    useHostVersion()
    return host.walkie
  },
  useKitOpenHostScreen:
    () =>
    (screen: string): boolean => {
      host.hostScreens.push(screen)
      return screen === 'personal-device-setup'
    },
  SCREEN_GUTTER: 16,
  Icon: ({ name }: { readonly name: string }): ReactNode =>
    createElement('i', { 'data-icon': name }),
  KitScreenScroll: plain('div'),
  ScreenToolbar: ({ title }: { readonly title: string }): ReactNode =>
    createElement('h1', { 'data-testid': 'toolbar' }, title),
  Section: ({ title, children }: { readonly title?: string } & Children): ReactNode =>
    createElement(
      'section',
      { 'data-title': title },
      title === undefined ? null : createElement('h2', null, title),
      children,
    ),
  Row: ({
    label,
    description,
    value,
    icon,
    onPress,
    right,
    disabled,
    danger,
    testID,
  }: RowLike): ReactNode =>
    createElement(
      'div',
      {
        'data-testid': testID,
        'data-icon': icon,
        'data-danger': danger === true ? 'true' : undefined,
        'aria-disabled': disabled === true ? 'true' : undefined,
      },
      createElement(
        Click,
        { onPress, disabled: onPress === undefined },
        createElement('span', null, label),
      ),
      description === undefined
        ? null
        : createElement('small', { 'data-part': 'description' }, description),
      value === undefined ? null : createElement('b', { 'data-part': 'value' }, value),
      right,
    ),
  ToggleRow: ({
    label,
    description,
    value,
    onValueChange,
    switchTestID,
  }: {
    readonly label: string
    readonly description?: string
    readonly value: boolean
    readonly onValueChange: (next: boolean) => void
    readonly switchTestID?: string
  }): ReactNode =>
    createElement(
      'div',
      null,
      createElement('span', null, label),
      createElement('small', null, description),
      createElement(
        Click,
        { testID: switchTestID, onPress: () => onValueChange(!value) },
        createElement('span', null, value ? 'on' : 'off'),
      ),
    ),
  EmptyState: ({ title, body, icon, tone, testID, action }: EmptyLike): ReactNode =>
    createElement(
      'div',
      { 'data-testid': testID, 'data-icon': icon, 'data-tone': tone },
      createElement('span', null, title),
      createElement('span', null, body),
      action === undefined
        ? null
        : createElement(
            Click,
            { testID: `${testID ?? 'empty'}-action`, onPress: action.onPress },
            createElement('span', null, action.label),
          ),
    ),
}

/** The real English catalogue, so a spec reads the same sentences a person does. */
export const ENGLISH: Readonly<Record<string, string>> = en
