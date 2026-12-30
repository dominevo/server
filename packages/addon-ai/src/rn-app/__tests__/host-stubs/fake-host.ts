/**
 * A fake host for mounting the Chat app in jsdom: the react-native primitives as DOM nodes, the kit's pieces as plain
 * boxes, and an assistant a spec steers (`host.engine`). It keeps what the specs read: what a press does, that a
 * disabled control does not answer, what is announced, and the key events of the field.
 */
import type { KitFiles, KitTextVars } from '@dominevo/viewer-kit'
import type { ReactNode, Ref } from 'react'
import {
  createElement,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react'
import { FakeEngine } from './fake-engine.js'
import { FakeFiles } from './fake-files.js'
import { FakePhotos } from './fake-photos.js'

interface Common {
  readonly children?: ReactNode
  readonly testID?: string
}

interface FakeConsent {
  readonly destination: { readonly destinationId: string }
  readonly allowed: boolean
}

export interface FakeHost {
  engine: FakeEngine
  /** What the hub says it looked at, as it says it; `null`: nothing, or a hub that cannot say it. */
  looks: object | null
  /** What the hub says of the service online that answers for it; `null` = none does. */
  consent: FakeConsent | null
  /** The other services online it offers. */
  others: readonly FakeConsent[]
  /** Who usually answers, as the hub keeps it. */
  usual: { readonly chat: string; readonly ownFirst: boolean }
  /** What the hub answers to another one; `null`: it keeps it. */
  usualSays: object | null
  /** The hub hears nothing. */
  hubFails: boolean
  /** The person's own accounts, as the hub tells them; `null`: this hub knows no such call. */
  own: object | null
  /** What it answers to each call about them, by its name; without one it did what was asked. */
  ownSays: Readonly<Record<string, object>>
  /** What the hub answers to the yes or no of a card. */
  changeSays: object | null
  /** What the switches of the home are, by device; what a tap does to them is written here. */
  switches: Record<string, boolean>
  /** The link to the picture of a camera, as the hub signs it; `null`: it refuses. */
  pictureLink: (deviceId: number) => object | null
  /** How often the hub was asked for the accounts. */
  ownReads: number
  /** Each other thing asked of the hub itself. */
  hub: { readonly call: string; readonly input: object | undefined }[]
  /** The words of each question put to the person. */
  questions: object[]
  settingsOpened: number
  copied: string[]
  /** The clipboard refuses. */
  copyFails: boolean
  /** Each address handed to the system. */
  addresses: string[]
  /** Nothing on this device can open it. */
  openFails: boolean
  notices: string[]
  /** Each device the app asked the viewer to open. */
  opened: { readonly deviceId: number; readonly options: object | undefined }[]
  /** What the viewer says to that. */
  opens: 'opened' | 'pending' | 'unavailable'
  /** The Back of the shell, while a piece of the app answers it. */
  back: (() => boolean) | null
  /** What the person says when asked. */
  sure: boolean
  /** They take their time: `decide` is their answer. */
  askLater: boolean
  decide: (sure: boolean) => void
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
  /** The files of each person. */
  files: (person: string) => FakeFiles
  /** The photos on this phone. */
  photos: FakePhotos
  /** What was written in the log. */
  logged: unknown[][]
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
  readonly keyboardDismissMode?: string
  readonly maintainVisibleContentPosition?: { readonly minIndexForVisible: number }
  readonly onScroll?: (event: unknown) => void
  readonly onContentSizeChange?: () => void
  readonly onLayout?: () => void
}

function filesOfEach(): (person: string) => FakeFiles {
  const all = new Map<string, FakeFiles>()
  return (person) => {
    const files = all.get(person) ?? new FakeFiles()
    all.set(person, files)
    return files
  }
}

const blank = (): FakeHost => ({
  engine: new FakeEngine(),
  looks: null,
  consent: null,
  others: [],
  usual: { chat: 'auto', ownFirst: true },
  usualSays: null,
  hubFails: false,
  own: null,
  ownSays: {},
  changeSays: null,
  switches: {},
  pictureLink: () => null,
  hub: [],
  ownReads: 0,
  questions: [],
  settingsOpened: 0,
  copied: [],
  copyFails: false,
  addresses: [],
  openFails: false,
  notices: [],
  opened: [],
  opens: 'opened',
  back: null,
  sure: true,
  askLater: false,
  decide: () => undefined,
  confirms: 0,
  toEnd: 0,
  scrolledTo: [],
  onScrollTo: () => undefined,
  top: () => 0,
  person: 'anna',
  files: filesOfEach(),
  photos: new FakePhotos(),
  logged: [],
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
  readonly accessible?: boolean
  readonly accessibilityRole?: string
  readonly accessibilityActions?: readonly { readonly name: string }[]
  readonly onAccessibilityAction?: (event: object) => void
  readonly onKeyDown?: (event: unknown) => void
  readonly accessibilityLabel?: string
  readonly onPress?: () => void
  readonly onLongPress?: () => void
  readonly disabled?: boolean
  readonly 'aria-live'?: 'polite' | 'assertive' | 'off'
  readonly 'aria-busy'?: boolean
  readonly 'aria-hidden'?: boolean
  readonly 'aria-checked'?: boolean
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

/** The styles of a list of them, the later ones over the earlier. */
function styleOf(style: unknown): Readonly<Record<string, unknown>> {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(styleOf))
  return typeof style === 'object' && style !== null ? { ...style } : {}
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
        'data-text-align': styleOf(props.style).textAlign,
        'data-font': styleOf(props.style).fontFamily,
        'data-role': props.accessibilityRole,
        'data-accessible': props.accessible,
        'data-actions': props.accessibilityActions?.map(({ name }) => name).join(' '),
        // A screen reader does the first action of the block.
        onDoubleClick: () =>
          props.onAccessibilityAction?.({
            nativeEvent: { actionName: props.accessibilityActions?.[0]?.name },
          }),
        onKeyDown: props.onKeyDown,
        'aria-label': props.accessibilityLabel,
        'aria-live': props['aria-live'],
        'aria-busy': props['aria-busy'],
        'aria-hidden': props['aria-hidden'],
        'aria-checked': props['aria-checked'],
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
  readonly secureTextEntry?: boolean
  readonly onChangeText?: (text: string) => void
  readonly onKeyPress?: (event: unknown) => void
  readonly ref?: Ref<{ focus: () => void }>
}

function TextInput({
  testID,
  value,
  placeholder,
  secureTextEntry,
  onChangeText,
  onKeyPress,
}: InputProps): ReactNode {
  return createElement('textarea', {
    'data-testid': testID,
    value,
    placeholder,
    'data-secure': secureTextEntry,
    onChange: (event: { readonly target: { readonly value: string } }) =>
      onChangeText?.(event.target.value),
    onKeyDown: onKeyPress,
  })
}

interface ScrollProps extends Common, ScrollCalls {
  readonly ref?: Ref<{ scrollToEnd: () => void; scrollTo: (to: { readonly y: number }) => void }>
}

function Scroll({ children, testID, ref, ...calls }: ScrollProps): ReactNode {
  if (testID === 'chat-scroll') host.scroll = calls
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
  ScrollView: box('div'),
  ActivityIndicator: (): ReactNode => createElement('i', { 'data-spinner': true }),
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
  Linking: {
    openURL: (url: string) => {
      host.addresses.push(url)
      return host.openFails ? Promise.reject(new Error('nothing opens it')) : Promise.resolve()
    },
  },
  useWindowDimensions: () => ({ ...WINDOW, fontScale: 1 }),
}

// the kit ------------------------------------------------------------------------------------------------------------

type Catalog = Readonly<Record<string, string>>

function lookUp(catalog: Catalog, key: string, vars: KitTextVars = {}): string {
  const plural = `${key}_${vars.count === 1 ? 'one' : 'other'}`
  const found = catalog[key] ?? catalog[plural] ?? key
  return found.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(vars[name] ?? ''))
}

const colors: Readonly<Record<string, string>> = new Proxy({}, { get: () => 'gray' })

interface Mutated {
  readonly choice?: string
  readonly ownFirst?: boolean
  readonly answer?: string
  readonly destinations?: readonly { readonly destinationId: string }[]
  readonly deviceId?: number
  readonly on?: boolean
}
interface Asked {
  readonly destinationId?: string
  readonly targets?: readonly { readonly deviceId: number }[]
}
const services = (): readonly FakeConsent[] =>
  host.consent === null ? host.others : [host.consent, ...host.others]

function readOf(method: string, input: Asked | undefined): object | null {
  if (method === 'getHomeConsent') {
    const named = input?.destinationId
    // As the hub: without a name it is the first of Automatic; one not offered is nobody.
    if (named === undefined) return host.consent
    return services().find(({ destination }) => destination.destinationId === named) ?? null
  }
  if (method === 'getChoices') return host.usual
  if (method === 'getAvailability') {
    return {
      state: 'ready',
      chat: { text: services().map(({ destination }) => destination) },
    }
  }
  if (method !== 'getDeviceStatusAggregateBatch') return host.looks
  return Object.fromEntries(
    Object.entries(host.switches).map(([id, on]) => [id, { switch: { on, lastChangedAt: 1 } }]),
  )
}

/** As the hub's own router says it. */
const noSuchCall = (call: string): Error =>
  Object.assign(new Error(`No procedure found on path "${call}"`), { data: { code: 'NOT_FOUND' } })

const OWN_DONE: Readonly<Record<string, string>> = {
  testOwnKey: 'works',
  addOwnAccount: 'saved',
  changeOwnKey: 'saved',
  updateOwnAccount: 'saved',
  retryOwnAccount: 'asked',
  removeOwnAccount: 'removed',
}

/** One client for the life of the app, as the kit's. */
const client = {
  query: (cap: string, method: string, input?: Asked) => {
    const call = `${cap}.${method}`
    if (method === 'getOwnAccounts') {
      host.ownReads += 1
      if (host.hubFails) return Promise.reject(new Error('not connected'))
      return host.own === null ? Promise.reject(noSuchCall(call)) : Promise.resolve(host.own)
    }
    if (call !== 'snapshot.getSnapshotLinks') return hear(call, input, readOf(method, input))
    const links = (input?.targets ?? []).map(({ deviceId }) => host.pictureLink(deviceId))
    if (!links.includes(null)) return hear(call, input, links)
    host.hub.push({ call, input })
    return Promise.reject(new Error('FORBIDDEN'))
  },
  mutate: (cap: string, method: string, input?: Mutated) => {
    if (method in OWN_DONE)
      return hear(`${cap}.${method}`, input, host.ownSays[method] ?? { status: OWN_DONE[method] })
    if (method === 'setOwnFirst' && !host.hubFails && input?.ownFirst !== undefined)
      host.usual = { ...host.usual, ownFirst: input.ownFirst }
    if (cap === 'homeChange') return hear(`${cap}.${method}`, input, host.changeSays)
    if (cap === 'switch') {
      if (!host.hubFails) host.switches[String(input?.deviceId)] = input?.on === true
      return hear(`${cap}.${method}`, input, null)
    }
    if (method === 'setChoice') {
      const said = host.usualSays ?? { status: 'saved' }
      if (host.usualSays === null && !host.hubFails)
        host.usual = { ...host.usual, chat: input?.choice ?? 'auto' }
      return hear(`${cap}.${method}`, input, said)
    }
    if (method === 'answerHomeConsent' && !host.hubFails) {
      const named = input?.destinations?.map(({ destinationId }) => destinationId) ?? []
      const answered = (one: FakeConsent): FakeConsent =>
        input?.answer === 'ask-again' || named.includes(one.destination.destinationId)
          ? { ...one, allowed: input?.answer === 'allow' }
          : one
      host.consent = host.consent === null ? null : answered(host.consent)
      host.others = host.others.map(answered)
    }
    return hear(`${cap}.${method}`, input, null)
  },
}
function hear(call: string, input: object | undefined, said: object | null): Promise<unknown> {
  host.hub.push({ call, input })
  return host.hubFails ? Promise.reject(new Error('not connected')) : Promise.resolve(said)
}

const NOBODY = { ok: false, reason: 'unavailable', why: 'no-scope' } as const
const nobodysFiles: KitFiles = {
  availability: { available: false, why: 'no-scope' },
  write: async () => NOBODY,
  read: async () => NOBODY,
  remove: async () => NOBODY,
  list: async () => NOBODY,
  usage: async () => NOBODY,
}

interface PickRowProps {
  readonly title: string
  readonly subtitle?: string
  readonly testID?: string
  readonly selection?: { readonly checked: boolean; readonly onToggle: () => void }
}
interface FormProps {
  readonly visible: boolean
  readonly values: Readonly<Record<string, string>>
  readonly onChange: (id: string, value: string) => void
  readonly onSubmit: () => void
  readonly testID?: string
}
interface BarProps extends Common {
  readonly visible?: boolean
  readonly actions: readonly (Action & { readonly disabled?: boolean })[]
}

interface RowProps {
  readonly label: string
  readonly description?: string
  readonly value?: string
  readonly testID?: string
  readonly disabled?: boolean
  readonly onPress?: () => void
}

interface TileProps {
  readonly label: string
  readonly value: string | null
  readonly unit?: string
  readonly testID?: string
}

interface ToggleProps {
  readonly label: string
  readonly description?: string
  readonly value: boolean
  readonly disabled?: boolean
  readonly switchTestID?: string
  readonly onValueChange: (value: boolean) => void
}

interface Action {
  readonly id: string
  readonly label: string
  readonly onPress: () => void
}

interface ToolbarProps {
  readonly title: string
  readonly actions: readonly Action[]
  readonly onBack?: () => void
}
interface LabelledProps {
  readonly label: string
  readonly testID?: string
  readonly kind?: string
  readonly icon?: string
  readonly disabled?: boolean
  readonly busy?: boolean
  readonly onPress: () => void
}
interface SearchProps {
  readonly value: string
  readonly placeholder?: string
  readonly testID?: string
  readonly onChange: (value: string) => void
}

const button = ({ id, label, onPress }: Action): ReactNode =>
  createElement(
    'button',
    { key: id, type: 'button', 'data-testid': `action-${id}`, onClick: onPress },
    label,
  )

/** Of a viewer that deletes an app's files with their person: only there is a chat kept. */
export const KEEPS = { KIT_FILES_END_WITH_PERSON: true }

/** Of a viewer that lets an app take photos. */
export const WITH_PHOTOS = { useKitImages: (): FakePhotos => host.photos }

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
      return Promise.resolve(!host.copyFails)
    },
  }),
  useConfirm: () => (options: object) => {
    host.confirms += 1
    host.questions.push(options)
    if (host.askLater)
      return new Promise<boolean>((resolve) => {
        host.decide = resolve
      })
    return Promise.resolve(host.sure)
  },
  useNotice:
    () =>
    ({ title }: { readonly title: string }) =>
      void host.notices.push(title),
  useKitOpenDevice: () => (deviceId: number, options?: object) => {
    host.opened.push({ deviceId, options })
    return host.opens
  },
  useHostBack: (handler: () => boolean) => {
    useEffect(() => {
      host.back = handler
      return () => void (host.back = null)
    })
  },
  useCapClient: () => client,
  useHubUrl: () => (path: string) => `https://hub.example${path}`,
  StatTile: ({ label, value, unit, testID }: TileProps): ReactNode =>
    createElement('p', { 'data-testid': testID }, [label, value ?? '—', unit].join('|')),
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
      chatChoices: engine.chatChoices,
      revision,
      openSettings: () => void (host.settingsOpened += 1),
    }
  },
  // As the kit does: another object for another person, not ready while nobody is known.
  useKitStorage: () => {
    const { person } = host
    return useMemo(() => ({ ready: person !== null }), [person])
  },
  useKitFiles: () => {
    const { person } = host
    return useMemo(() => (person === null ? nobodysFiles : host.files(person)), [person])
  },
  logger: { warn: (...said: unknown[]) => void host.logged.push(said) },
  withAlpha: (color: string) => color,
  Section: ({ title, testID, children }: Common & { readonly title?: string }): ReactNode =>
    createElement('section', { 'data-testid': testID }, createElement('h3', null, title), children),
  MenuRow: ({ label, testID, icon, disabled, onPress }: LabelledProps): ReactNode =>
    createElement(
      'button',
      {
        type: 'button',
        'data-testid': testID,
        'data-icon': icon,
        'aria-disabled': disabled,
        onClick: disabled === true ? undefined : onPress,
      },
      label,
    ),
  DataListRow: ({ title, subtitle, testID, selection }: PickRowProps): ReactNode =>
    createElement(
      'button',
      {
        type: 'button',
        'data-testid': testID,
        'aria-checked': selection?.checked,
        onClick: selection?.onToggle,
      },
      `${title}|${subtitle ?? ''}`,
    ),
  FormSheet: (props: FormProps): ReactNode =>
    props.visible
      ? createElement(
          'form',
          { 'data-testid': props.testID },
          Object.entries(props.values).map(([id, value]) =>
            createElement('input', {
              key: id,
              'data-testid': `field-${id}`,
              value,
              onChange: (event: { readonly target: { readonly value: string } }) =>
                props.onChange(id, event.target.value),
            }),
          ),
          createElement(
            'button',
            { type: 'button', 'data-testid': 'form-save', onClick: props.onSubmit },
            'ok',
          ),
        )
      : null,
  ErrorState: (props: { readonly title: string; readonly onRetry?: () => void }): ReactNode =>
    createElement(
      'button',
      { type: 'button', 'data-testid': 'chat-past-retry', onClick: props.onRetry },
      props.title,
    ),
  SelectionBar: ({ visible, actions, children }: BarProps): ReactNode =>
    createElement(
      'div',
      null,
      children,
      visible === false
        ? null
        : actions.map((action) =>
            button({
              ...action,
              onPress: action.disabled === true ? () => undefined : action.onPress,
            }),
          ),
    ),
  Row: (props: RowProps): ReactNode =>
    createElement(
      'button',
      {
        type: 'button',
        'data-testid': props.testID,
        'data-opens': props.onPress !== undefined && props.disabled !== true,
        onClick: props.disabled === true ? undefined : props.onPress,
      },
      [props.label, props.description ?? '', props.value ?? ''].join('|'),
    ),
  waitMs: () => host.settled,
  MODAL_DISMISS_SETTLE_MS: 450,
  SCREEN_GUTTER: 16,
  CONTROL: { sm: 28, md: 34, lg: 44 },
  ICON: { sm: 14, md: 16, lg: 18 },
  Icon: ({ name }: { readonly name: string }): ReactNode =>
    createElement('i', { 'data-icon': name }),
  Button: ({ label, testID, onPress, disabled, busy, kind }: LabelledProps): ReactNode =>
    createElement(
      'button',
      {
        type: 'button',
        'data-testid': testID,
        'data-kind': kind ?? 'primary',
        onClick: disabled === true || busy === true ? undefined : onPress,
      },
      label,
    ),
  ToggleRow: (props: ToggleProps): ReactNode =>
    createElement(
      'button',
      {
        type: 'button',
        role: 'switch',
        'data-testid': props.switchTestID,
        'aria-checked': props.value,
        onClick: props.disabled === true ? undefined : () => props.onValueChange(!props.value),
      },
      [props.label, props.description ?? ''].join('|'),
    ),
  EmptyState: ({ title }: { readonly title: string }): ReactNode => createElement('p', null, title),
  SearchField: (props: SearchProps): ReactNode =>
    createElement('input', {
      'data-testid': props.testID,
      value: props.value,
      placeholder: props.placeholder,
      onChange: (event: { readonly target: { readonly value: string } }) =>
        props.onChange(event.target.value),
    }),
  SheetHeader: ({ title }: { readonly title: string }): ReactNode =>
    createElement('h2', null, title),
  SheetModal: (props: Common & { readonly visible: boolean }): ReactNode =>
    props.visible ? createElement('div', { 'data-testid': props.testID }, props.children) : null,
  TABULAR: { fontVariant: ['tabular-nums'] },
  SkeletonBox: (): ReactNode => createElement('i', { 'data-skeleton': true }),
  KitScreenScroll: Scroll,
  ScreenToolbar: (props: ToolbarProps) =>
    createElement(
      'header',
      null,
      props.onBack === undefined ? null : button({ id: 'back', label: '<', onPress: props.onBack }),
      createElement('h1', null, props.title),
      props.actions.map(button),
    ),
  ActionSheet: (props: { readonly visible: boolean; readonly actions: readonly Action[] }) =>
    props.visible
      ? createElement('div', { 'data-testid': 'sheet' }, props.actions.map(button))
      : null,
}
