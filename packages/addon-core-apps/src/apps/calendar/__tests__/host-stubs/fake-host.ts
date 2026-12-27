/**
 * A fake host for mounting the Calendar screen in jsdom: the react-native primitives as DOM nodes and the kit's hooks
 * and components over plain React state. It is a stand-in for what the real viewer provides, not a copy of it: it
 * draws no styling, but it keeps the behaviour the screen's specs read: a hub that answers (or does not) per cap
 * method, a session feature that can still be pending, launch params that hand a NEW object at every open (host
 * API 25), a confirm that answers what the spec says, and a modal that exists only while visible.
 */
import { CALENDARS_READ_MAX_RANGE_DAYS, CALENDARS_READ_RANGE_ERROR_CODE } from '@dominevo/types'
import {
  createElement,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { ReactNode, Ref } from 'react'
import en from '../../../../../i18n/en.json'

type Handler = unknown | ((input: unknown) => unknown)
type FeatureState = 'pending' | 'granted' | 'denied' | 'unavailable'
type Style = unknown
interface Children {
  readonly children?: ReactNode
}

interface ScrollMetrics {
  readonly offsetY: number
  readonly viewportHeight: number
  readonly contentHeight: number
}
const AT_END: ScrollMetrics = { offsetY: 1200, viewportHeight: 800, contentHeight: 2000 }

/** Everything a spec can steer or read. `setHost` re-renders every consumer. */
export interface FakeHost {
  hub: Record<string, Handler>
  feature: FeatureState
  launch: Readonly<Record<string, string>>
  wide: boolean
  confirmAnswer: boolean | Promise<boolean>
  asked: string[]
  /** The message of every confirm that was asked, in order. */
  askedMessages: string[]
  /** Every notice shown: title and message. */
  notices: { readonly title: string; readonly message: string | null }[]
  navigated: string[]
  stored: Map<string, string>
  warnings: string[]
  /** Set, every view with `onLayout` is told a size: its place among its siblings times `CELL`, a scroller `STRIP`. */
  measured: boolean
  /** Every `scrollTo` a scroller was given, in order. */
  scrolled: number[]
  /** The handler the app gave the host for Back; a spec presses Back by calling it. */
  back: (() => boolean) | null
  /** What the bottom bar covers of the app body. */
  bottomInset: number
  /** The section each `AppSections` state key was left on, as the kit remembers it. */
  sectionMemory: Map<string, string>
  /** Where a screen scroller is when a spec scrolls it; the default is its very end. */
  scrollMetrics: ScrollMetrics
  /** The hub and the person signed in: what the host keys `useKitStorage` by. */
  scope: string
  /** The device store per hub and person (`useKitStorage`). */
  personStored: Map<string, string>
  /** What the hub says of one feature, where it is not what `feature` says of all of them. */
  features: Readonly<Record<string, FeatureState>>
  admin: boolean
  /** The page is the one on top of the app's stack (`useIsFocused`). */
  focused: boolean
  /** Every address opened outside the app, in order. */
  opened: string[]
  /** Every call that reached the hub, in order: `cap.method` and its input. */
  calls: { readonly name: string; readonly input: unknown }[]
}

/** The made-up sizes of a measured host: one child of a row, and the width a scroller shows. */
export const CELL = 50
export const STRIP = 200

const listeners = new Set<() => void>()
let version = 0

export const host: FakeHost = {
  hub: {},
  feature: 'granted',
  launch: {},
  wide: false,
  confirmAnswer: true,
  asked: [],
  askedMessages: [],
  notices: [],
  navigated: [],
  stored: new Map(),
  warnings: [],
  measured: false,
  scrolled: [],
  back: null,
  bottomInset: 0,
  sectionMemory: new Map(),
  scrollMetrics: AT_END,
  scope: 'hub-a/alice',
  personStored: new Map(),
  features: {},
  admin: false,
  focused: true,
  opened: [],
  calls: [],
}
export const platform = { OS: 'ios' }

export function resetHost(): void {
  Object.assign(host, {
    hub: {},
    feature: 'granted',
    launch: {},
    wide: false,
    confirmAnswer: true,
    asked: [],
    askedMessages: [],
    notices: [],
    navigated: [],
    stored: new Map(),
    warnings: [],
    measured: false,
    scrolled: [],
    back: null,
    bottomInset: 0,
    sectionMemory: new Map(),
    scrollMetrics: AT_END,
    scope: 'hub-a/alice',
    personStored: new Map(),
    features: {},
    admin: false,
    focused: true,
    opened: [],
    calls: [],
  })
  platform.OS = 'ios'
  bump()
}

/** Change a field and re-render. A launch is always a new object, as the host hands one at every open. */
export function setHost(
  patch: Partial<Omit<FakeHost, 'launch'>> & { launch?: Readonly<Record<string, string>> },
): void {
  Object.assign(host, patch, patch.launch === undefined ? {} : { launch: { ...patch.launch } })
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
  readonly onPress?: () => void
  readonly disabled?: boolean
  readonly testID?: string
  readonly accessibilityLabel?: string
  readonly style?: Style
  readonly onPressIn?: () => void
  readonly onPressOut?: () => void
}

function Pressable({
  children,
  onPress,
  onPressIn,
  onPressOut,
  disabled,
  testID,
  accessibilityLabel,
  style,
}: PressProps): ReactNode {
  return createElement(
    'div',
    {
      role: 'button',
      tabIndex: 0,
      'data-testid': testID,
      'aria-label': accessibilityLabel,
      'aria-disabled': disabled === true ? 'true' : undefined,
      'data-width': widthOf(style),
      onMouseDown: onPressIn,
      onMouseUp: onPressOut,
      onClick: disabled === true ? undefined : onPress,
    },
    children,
  )
}

/** The background colour a style (object or array of them) paints, so a spec can read which colour a view wears. */
function backgroundOf(style: Style): string | undefined {
  if (Array.isArray(style))
    return style.map(backgroundOf).findLast((colour) => colour !== undefined)
  if (typeof style !== 'object' || style === null || !('backgroundColor' in style)) return undefined
  return typeof style.backgroundColor === 'string' ? style.backgroundColor : undefined
}

/** The bottom padding a style sets, so a spec can read whether a body clears the bottom bar. */
function padBottomOf(style: Style): number | undefined {
  if (Array.isArray(style)) return style.map(padBottomOf).findLast((pad) => pad !== undefined)
  if (typeof style !== 'object' || style === null || !('paddingBottom' in style)) return undefined
  return typeof style.paddingBottom === 'number' ? style.paddingBottom : undefined
}

/** The width a style fixes, so a spec can read how far a press zone reaches. */
function widthOf(style: Style): number | undefined {
  if (Array.isArray(style)) return style.map(widthOf).findLast((width) => width !== undefined)
  if (typeof style !== 'object' || style === null || !('width' in style)) return undefined
  return typeof style.width === 'number' ? style.width : undefined
}

interface LayoutEvent {
  readonly nativeEvent: {
    readonly layout: {
      readonly x: number
      readonly y: number
      readonly width: number
      readonly height: number
    }
  }
}
interface ViewLike extends Children {
  readonly testID?: string
  readonly accessibilityLabel?: string
  readonly style?: Style
  readonly onLayout?: (event: LayoutEvent) => void
}

/** Tells `onLayout` once, after mount, as the host does; only on a `measured` host. */
function useLayoutOnce(
  onLayout: ViewLike['onLayout'],
  layoutOf: (element: HTMLElement) => { readonly x: number; readonly width: number },
): Ref<HTMLElement> {
  const element = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!host.measured || onLayout === undefined || element.current === null) return
    onLayout({ nativeEvent: { layout: { ...layoutOf(element.current), y: 0, height: CELL } } })
    // The host tells a layout when it changes; here nothing moves after mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return element
}

function View({ children, testID, accessibilityLabel, style, onLayout }: ViewLike): ReactNode {
  const ref = useLayoutOnce(onLayout, (element) => ({
    x: [...(element.parentElement?.children ?? [])].indexOf(element) * CELL,
    width: CELL,
  }))
  return createElement(
    'div',
    {
      ref,
      'data-testid': testID,
      'aria-label': accessibilityLabel,
      'data-bg': backgroundOf(style),
      'data-pad-bottom': padBottomOf(style),
    },
    children,
  )
}

interface ScrollHandle {
  readonly scrollTo: (to: { readonly x?: number }) => void
}
function ScrollView({
  children,
  testID,
  onLayout,
  ref,
  contentContainerStyle,
}: ViewLike & {
  readonly ref?: Ref<ScrollHandle>
  readonly contentContainerStyle?: Style
}): ReactNode {
  const element = useLayoutOnce(onLayout, () => ({ x: 0, width: STRIP }))
  useImperativeHandle(ref, () => ({ scrollTo: ({ x }) => void host.scrolled.push(x ?? 0) }), [])
  return createElement(
    'div',
    { ref: element, 'data-testid': testID, 'data-pad-bottom': padBottomOf(contentContainerStyle) },
    children,
  )
}

const plain =
  (tag: string) =>
  ({
    children,
    testID,
    accessibilityLabel,
    style,
    onPress,
  }: Children & {
    readonly testID?: string
    readonly accessibilityLabel?: string
    readonly style?: Style
    readonly onPress?: () => void
  }): ReactNode =>
    createElement(
      tag,
      {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        'data-bg': backgroundOf(style),
        onClick: onPress,
      },
      children,
    )

export const reactNative = {
  View,
  Text: plain('span'),
  ScrollView,
  Pressable,
  StyleSheet: { create: <T>(styles: T): T => styles, flatten: (style: Style): Style => style },
  PixelRatio: { getFontScale: (): number => 1, get: (): number => 1 },
  Platform: platform,
  Linking: { openURL: (url: string): Promise<void> => Promise.resolve(void host.opened.push(url)) },
}

export const safeArea = { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }
export const navigation = {
  useNavigation: () => ({
    navigate: (route: string) => host.navigated.push(route),
    goBack: () => undefined,
  }),
  useIsFocused: (): boolean => {
    useHostVersion()
    return host.focused
  },
}

// the kit ------------------------------------------------------------------------------------------------------------

const colorProxy: Record<string, string> = new Proxy(
  {},
  { get: (_target, token) => `token:${String(token)}` },
)
const THEME = { colors: colorProxy }
/** The dark theme with a real hex per colour slot: the calendar's automatic colour picks the slot nearest to the hub stamp. */
const SLOT_HEX: Record<string, string> = {
  primary: '#3366cc',
  info: '#33aacc',
  success: '#33cc66',
  warning: '#ccaa33',
  favourite: '#cc33aa',
  danger: '#cc3333',
  live: '#ff6600',
  stationary: '#888888',
}
const darkTheme: Record<string, string> = new Proxy(SLOT_HEX, {
  get: (slots, token) => slots[String(token)] ?? '#202020',
})

interface CatalogEntries {
  readonly [key: string]: string
}
interface CatalogsArg {
  readonly en: CatalogEntries
}
const interpolate = (text: string, vars?: Record<string, string | number>): string =>
  text.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(vars?.[name] ?? ''))

function useKitCatalog(
  catalogs: CatalogsArg,
): (key: string, vars?: Record<string, string | number>) => string {
  return useCallback(
    (key, vars) => {
      const count = vars?.['count']
      const plural =
        count === undefined ? undefined : catalogs.en[`${key}_${count === 1 ? 'one' : 'other'}`]
      return interpolate(plural ?? catalogs.en[key] ?? key, vars)
    },
    [catalogs],
  )
}

interface QueryState {
  readonly data: unknown
  readonly error: Error | null
  readonly isError: boolean
  readonly isPending: boolean
  readonly isFetching: boolean
  /** When the data shown was received; 0 while it is another input's, kept up meanwhile. */
  readonly dataUpdatedAt: number
}

/** What the hub's API client throws: the code is data on the error, as the real one carries it. */
export class HubError extends Error {
  readonly data: { readonly code: string }
  constructor(code: string, message: string) {
    super(message)
    this.data = { code }
  }
}

/** The hub mounts a capability under its camelCase name (`calendarsRead`): `calendars-read` answers "no procedure". */
const MOUNTED_NAME = /^[a-z][a-zA-Z0-9]*$/

interface WindowLike {
  readonly startMs: number
  readonly endMs: number
}
function isWindow(input: unknown): input is WindowLike {
  return (
    typeof input === 'object' &&
    input !== null &&
    'startMs' in input &&
    'endMs' in input &&
    typeof input.startMs === 'number' &&
    typeof input.endMs === 'number'
  )
}
const DAY_MS = 86_400_000
/** The hub refuses a `calendarsRead.listEvents` window wider than its limit, to the millisecond; so does this one. */
function refusedWindow(cap: string, method: string, input: unknown): Error | null {
  if (cap !== 'calendarsRead' || method !== 'listEvents' || !isWindow(input)) return null
  const spanMs = input.endMs - input.startMs
  if (input.startMs >= 0 && spanMs >= 0 && spanMs <= CALENDARS_READ_MAX_RANGE_DAYS * DAY_MS)
    return null
  return new Error(
    `${CALENDARS_READ_RANGE_ERROR_CODE}: the window is ${Math.ceil(spanMs / DAY_MS)} days, the limit is ${CALENDARS_READ_MAX_RANGE_DAYS} days`,
  )
}

function answer(cap: string, method: string, input: unknown): Promise<unknown> {
  if (!MOUNTED_NAME.test(cap))
    return Promise.reject(new Error(`No procedure on path "${cap}.${method}"`))
  const refused = refusedWindow(cap, method, input)
  if (refused !== null) return Promise.reject(refused)
  host.calls.push({ name: `${cap}.${method}`, input })
  const handler = host.hub[`${cap}.${method}`]
  if (handler === undefined) return Promise.resolve(null)
  return new Promise((resolve) =>
    resolve(typeof handler === 'function' ? (handler as (i: unknown) => unknown)(input) : handler),
  )
}

/**
 * The host's query keeps the previous object when the hub's answer says the same (structural sharing), keeps the last data
 * when a later read fails, and resolves `refetch` with the result: a screen that relies on a new object per read, or on the
 * data going away, must fail here as it would there.
 */
interface CapQueryOptions {
  readonly enabled?: boolean
  readonly keepPrevious?: boolean
  readonly refetchIntervalMs?: number
}
interface KeyedQueryState extends QueryState {
  readonly key: string
}
const UNANSWERED: QueryState = {
  data: undefined,
  error: null,
  isError: false,
  isPending: true,
  isFetching: true,
  dataUpdatedAt: 0,
}

/**
 * The host's query. As there, an input that changes starts unanswered at once, in the same render: only
 * `keepPrevious` leaves the previous input's data up while the next loads (and drops it if that read fails).
 */
function useCapQuery(
  cap: string,
  method: string,
  input?: unknown,
  opts?: CapQueryOptions,
): QueryState & { readonly refetch: () => Promise<QueryState> } {
  const enabled = opts?.enabled !== false
  const keepPrevious = opts?.keepPrevious === true
  const key = JSON.stringify([cap, method, input ?? null])
  const [state, setState] = useState<KeyedQueryState>({ ...UNANSWERED, key })
  const latest = useRef<unknown>(undefined)
  const receivedAt = useRef(0)
  const run = useCallback(async (): Promise<QueryState> => {
    setState((previous) => ({ ...previous, isFetching: true }))
    let result: QueryState
    try {
      const fresh = await answer(cap, method, input)
      if (latest.current === undefined || JSON.stringify(fresh) !== JSON.stringify(latest.current))
        latest.current = fresh
      receivedAt.current = Date.now()
      result = {
        data: latest.current,
        error: null,
        isError: false,
        isPending: false,
        isFetching: false,
        dataUpdatedAt: receivedAt.current,
      }
    } catch (error) {
      result = {
        data: latest.current,
        error: error instanceof Error ? error : new Error(String(error)),
        isError: true,
        isPending: false,
        isFetching: false,
        dataUpdatedAt: receivedAt.current,
      }
    }
    setState({ ...result, key })
    return result
    // `key` stands for the input: a new object each render must not re-read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  // A query that is switched off asks nothing, as on the host.
  useEffect(() => {
    latest.current = undefined
    receivedAt.current = 0
    if (enabled) void run()
  }, [run, enabled])
  const everyMs = opts?.refetchIntervalMs
  useEffect(() => {
    if (!enabled || everyMs === undefined) return undefined
    const timer = setInterval(() => void run(), everyMs)
    return () => clearInterval(timer)
  }, [run, enabled, everyMs])
  const shown: QueryState =
    state.key === key ? state : { ...UNANSWERED, data: keepPrevious ? state.data : undefined }
  return { ...shown, refetch: run }
}

function useCapMutation(
  cap: string,
  method: string,
): { readonly mutateAsync: (input: unknown) => Promise<unknown>; readonly isPending: boolean } {
  const [isPending, setPending] = useState(false)
  const mutateAsync = useCallback(
    async (input: unknown): Promise<unknown> => {
      setPending(true)
      try {
        const result = await answer(cap, method, input)
        if (result === null) throw new Error(`fake host: no answer for ${cap}.${method}`)
        return result
      } finally {
        setPending(false)
      }
    },
    [cap, method],
  )
  return { mutateAsync, isPending }
}

const noop = (): void => undefined
const logger = {
  debug: noop,
  info: noop,
  error: noop,
  warn: (...args: unknown[]): void => {
    host.warnings.push(args.map(String).join(' '))
  },
}

const storage = {
  ready: true,
  getItem: (key: string): Promise<string | null> => Promise.resolve(host.stored.get(key) ?? null),
  setItem: (key: string, value: string): Promise<void> => {
    host.stored.set(key, value)
    return Promise.resolve()
  },
  removeItem: (key: string): Promise<void> => {
    host.stored.delete(key)
    return Promise.resolve()
  },
}

interface ActionLike {
  readonly id: string
  readonly label: string
  readonly onPress: () => void
}
interface ButtonLike {
  readonly label: string
  readonly onPress?: () => void
  readonly disabled?: boolean
  readonly testID?: string
}

interface RowLike {
  readonly label: string
  readonly description?: string
  readonly value?: string
  readonly onPress?: () => void
  readonly testID?: string
  readonly leading?: ReactNode
  readonly right?: ReactNode
  readonly disabled?: boolean
  readonly checked?: boolean
}
interface ToggleRowLike {
  readonly label: string
  readonly description?: string
  readonly value: boolean
  readonly onValueChange: (next: boolean) => void
  readonly accessory?: ReactNode
  readonly detail?: ReactNode
  readonly descriptionTestID?: string
  readonly switchTestID?: string
}
/** The multi-choice selector as the app uses it: controlled open, ticks handed back one by one, a Done that closes. */
interface SelectorLike {
  readonly label: string
  readonly options?: readonly {
    readonly value: string
    readonly label: string
    readonly detail?: string
  }[]
  readonly value: readonly string[]
  readonly onChange: (value: readonly string[]) => void
  readonly open?: boolean
  readonly onOpenChange?: (open: boolean) => void
  readonly testID?: string
}

interface FormSheetLike {
  readonly visible: boolean
  readonly title: string
  readonly fields: readonly { readonly id: string; readonly label: string }[]
  readonly values: Readonly<Record<string, string>>
  readonly onChange: (id: string, value: string) => void
  readonly serverErrors?: Readonly<Record<string, string>>
  readonly onSubmit: () => void
  readonly testID?: string
}

const button = ({ label, onPress, disabled, testID }: ButtonLike): ReactNode =>
  createElement(
    Pressable,
    { onPress, disabled: disabled === true, testID },
    createElement('span', null, label),
  )

/** `useKitStorage`: one store per hub and person, as the host keys it. */
const personStorage = {
  ready: true,
  getItem: (key: string): Promise<string | null> =>
    Promise.resolve(host.personStored.get(`${host.scope}/${key}`) ?? null),
  setItem: (key: string, value: string): Promise<void> => {
    host.personStored.set(`${host.scope}/${key}`, value)
    return Promise.resolve()
  },
  removeItem: (key: string): Promise<void> => {
    host.personStored.delete(`${host.scope}/${key}`)
    return Promise.resolve()
  },
}

interface ScrollEventLike {
  readonly nativeEvent: {
    readonly contentOffset: { readonly y: number }
    readonly layoutMeasurement: { readonly height: number }
    readonly contentSize: { readonly height: number }
  }
}
interface ScreenScrollLike extends Children {
  readonly testID?: string
  readonly onScroll?: (event: ScrollEventLike) => void
}
/** The kit's screen scroller: a scroll tells `onScroll` where `host.scrollMetrics` says the list is. It measures nothing. */
function ScreenScroll({ children, testID, onScroll }: ScreenScrollLike): ReactNode {
  const scrolled = (): void =>
    onScroll?.({
      nativeEvent: {
        contentOffset: { y: host.scrollMetrics.offsetY },
        layoutMeasurement: { height: host.scrollMetrics.viewportHeight },
        contentSize: { height: host.scrollMetrics.contentHeight },
      },
    })
  return createElement('div', { 'data-testid': testID, onScroll: scrolled }, children)
}

const DISMISS_MS = 450

interface SectionLike {
  readonly id: string
  readonly label: string
  readonly render: () => ReactNode
}
interface AppSectionsLike {
  readonly sections: readonly SectionLike[]
  readonly initial?: string
  readonly stateKey?: string
  readonly onChange?: (id: string) => void
}

/**
 * The kit's bottom bar, as the host behaves: the active section is its own state, set once at mount from what the
 * state key remembers, else `initial`, else the first section; only the active section is rendered, in ONE slot (so
 * two sections that render the same component are the same React instance unless they carry a key); a press on a tab
 * reports through `onChange`; a section that is no longer listed falls back WITHOUT reporting.
 */
function AppSections({
  sections,
  initial,
  stateKey = 'app',
  onChange,
}: AppSectionsLike): ReactNode {
  const [chosen, setChosen] = useState<string | undefined>(
    () => host.sectionMemory.get(stateKey) ?? initial,
  )
  const active =
    sections.find((section) => section.id === chosen) ??
    sections.find((section) => section.id === initial) ??
    sections[0]
  const choose = (id: string): void => {
    host.sectionMemory.set(stateKey, id)
    setChosen(id)
    onChange?.(id)
  }
  return createElement(
    'div',
    { 'data-testid': 'app-sections', 'data-active': active?.id },
    createElement('div', null, active?.render()),
    sections.map((section) =>
      createElement(Pressable, {
        key: section.id,
        onPress: () => choose(section.id),
        testID: `section-tab-${section.id}`,
        accessibilityLabel: section.label,
      }),
    ),
  )
}

export const kit = {
  logger,
  useKitTheme: () => THEME,
  KIT_THEME: { dark: darkTheme, light: colorProxy },
  useKitCatalog,
  useCapQuery,
  useCapMutation,
  KIT_MAX_APP_SECTIONS: 6,
  useKitFeature: (feature: string): FeatureState => {
    useHostVersion()
    return host.features[feature] ?? host.feature
  },
  useKitIsAdmin: (): boolean => {
    useHostVersion()
    return host.admin
  },
  useHubUrl:
    () =>
    (path: string): string =>
      `https://hub.example${path}`,
  useKitLanguage: () => ({ resolved: 'en' }),
  useKitFeatureRetry: () => noop,
  useKitLaunchParams: (): Readonly<Record<string, string>> => {
    useHostVersion()
    return host.launch
  },
  useKitHubStorage: () => storage,
  useKitStorage: () => {
    useHostVersion()
    return personStorage
  },
  useDateLocale: (): string => 'en',
  weekdayInitials: (): readonly string[] => ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
  useKitWideDetailLayout: (): boolean => {
    useHostVersion()
    return host.wide
  },
  useHostBack: (handler: () => boolean): void => {
    host.back = handler
  },
  AppSections,
  useKitBottomInset: (): number => {
    useHostVersion()
    return host.bottomInset
  },
  useConfirm:
    () =>
    async (options: { readonly title: string; readonly message?: string }): Promise<boolean> => {
      host.asked.push(options.title)
      host.askedMessages.push(options.message ?? '')
      return host.confirmAnswer
    },
  useNotice:
    () =>
    (options: { readonly title: string; readonly message?: string }): void => {
      host.notices.push({ title: options.title, message: options.message ?? null })
    },
  remainingDismissMs: (closedAtMs: number | null, nowMs: number): number =>
    closedAtMs === null ? 0 : Math.max(0, DISMISS_MS - (nowMs - closedAtMs)),
  waitMs: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
  SCREEN_GUTTER: 16,
  TIME_GRID_GUTTER: 48,
  SHEET_ICON_BUTTON_SIZE: 32,
  CONTROL: { sm: 32, md: 40, lg: 48 },
  ICON: { sm: 14, md: 18, lg: 20 },
  TABULAR: {},
  withAlpha: (color: string): string => color,
  Icon: ({ name }: { readonly name: string }): ReactNode =>
    createElement('i', { 'data-icon': name }),
  SkeletonBox: plain('div'),
  TimeGrid: (): ReactNode => null,
  SwatchGrid: ({
    swatches,
    selected,
    onSelect,
  }: {
    readonly swatches: readonly { readonly id: string; readonly color: string }[]
    readonly selected?: string
    readonly onSelect: (id: string) => void
  }): ReactNode =>
    createElement(
      'div',
      { 'data-testid': 'swatch-grid', 'data-selected': selected },
      swatches.map((swatch) =>
        createElement('div', {
          key: swatch.id,
          'data-swatch': swatch.id,
          'data-color': swatch.color,
          role: 'button',
          onClick: () => onSelect(swatch.id),
        }),
      ),
    ),
  KitScreenScroll: ScreenScroll,
  ScreenToolbar: ({
    title,
    actions,
    onBack,
  }: {
    readonly title: string
    readonly actions?: readonly ActionLike[]
    readonly onBack?: () => void
  }): ReactNode =>
    createElement(
      'div',
      null,
      onBack === undefined
        ? null
        : createElement(Pressable, { onPress: onBack, testID: 'toolbar-back' }),
      createElement('span', null, title),
      (actions ?? []).map((action) =>
        createElement(Pressable, {
          key: action.id,
          onPress: action.onPress,
          accessibilityLabel: action.label,
          testID: `toolbar-${action.id}`,
        }),
      ),
    ),
  SheetModal: ({
    visible,
    children,
    dialogLabel,
  }: Children & { readonly visible: boolean; readonly dialogLabel?: string }): ReactNode =>
    visible ? createElement('div', { role: 'dialog', 'aria-label': dialogLabel }, children) : null,
  SheetHeader: ({
    title,
    onClose,
    testID,
  }: {
    readonly title: string
    readonly onClose: () => void
    readonly testID?: string
  }): ReactNode =>
    createElement(
      'div',
      { 'data-testid': testID },
      createElement('span', null, title),
      createElement(Pressable, { onPress: onClose, accessibilityLabel: 'Close' }),
    ),
  SheetIconButton: ({
    label,
    onPress,
    disabled,
    testID,
  }: {
    readonly label: string
    readonly onPress: () => void
    readonly disabled?: boolean
    readonly testID?: string
  }): ReactNode =>
    createElement(Pressable, { onPress, disabled, testID, accessibilityLabel: label }),
  Button: button,
  Row: ({
    label,
    description,
    value,
    onPress,
    testID,
    leading,
    right,
    disabled,
    checked,
  }: RowLike): ReactNode =>
    createElement(
      'div',
      null,
      createElement(
        Pressable,
        { onPress, testID, disabled: onPress === undefined || disabled === true },
        leading,
        createElement('span', null, label),
        createElement('span', null, description),
        createElement('span', null, value),
        checked === true ? createElement('i', { 'data-checked': 'true' }) : null,
      ),
      // Beside the row, not inside it: a trailing control takes its own press, as on the host.
      right,
    ),
  ToggleRow: ({
    label,
    description,
    value,
    onValueChange,
    accessory,
    detail,
    descriptionTestID,
    switchTestID,
  }: ToggleRowLike): ReactNode =>
    createElement(
      'div',
      null,
      createElement(
        Pressable,
        { onPress: () => onValueChange(!value) },
        createElement('span', null, label),
        createElement(
          'span',
          { 'data-testid': descriptionTestID ?? 'row-description' },
          description,
        ),
      ),
      // The switch itself: it takes its own press, so a row that is pressable around it does not also open.
      switchTestID === undefined
        ? null
        : createElement('div', {
            role: 'switch',
            'aria-checked': value ? 'true' : 'false',
            'data-testid': switchTestID,
            onClick: (event: { stopPropagation: () => void }) => {
              event.stopPropagation()
              onValueChange(!value)
            },
          }),
      accessory,
      detail,
    ),
  Section: ({
    title,
    children,
    testID,
  }: Children & { readonly title?: string; readonly testID?: string }): ReactNode =>
    createElement(
      'div',
      { 'data-testid': testID },
      title === undefined ? null : createElement('span', null, title),
      children,
    ),
  Selector: ({
    label,
    options = [],
    value,
    onChange,
    open,
    onOpenChange,
    testID,
  }: SelectorLike): ReactNode =>
    open === true
      ? createElement(
          'div',
          { role: 'dialog', 'aria-label': label, 'data-testid': testID },
          options.map((option) =>
            createElement(
              Pressable,
              {
                key: option.value,
                onPress: () =>
                  onChange(
                    value.includes(option.value)
                      ? value.filter((id) => id !== option.value)
                      : [...value, option.value],
                  ),
                testID: `${testID ?? 'selector'}-${option.value}`,
              },
              createElement('span', null, option.label),
              createElement('span', null, option.detail),
            ),
          ),
          createElement(
            Pressable,
            { onPress: () => onOpenChange?.(false), testID: `${testID ?? 'selector'}-done` },
            createElement('span', null, 'Done'),
          ),
        )
      : null,
  TextField: ({
    value,
    onChangeText,
    testID,
    placeholder,
  }: {
    readonly value: string
    readonly onChangeText: (text: string) => void
    readonly testID?: string
    readonly placeholder?: string
  }): ReactNode =>
    createElement('input', {
      value,
      placeholder,
      'data-testid': testID,
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
    }),
  ActionSheet: ({
    visible,
    actions,
  }: {
    readonly visible: boolean
    readonly actions: readonly ActionLike[]
  }): ReactNode =>
    visible
      ? createElement(
          'div',
          { role: 'menu' },
          actions.map((action) =>
            createElement(
              Pressable,
              { key: action.id, onPress: action.onPress },
              createElement('span', null, action.label),
            ),
          ),
        )
      : null,
  EmptyState: ({
    title,
    body,
    testID,
    action,
  }: {
    readonly title: string
    readonly body?: string
    readonly testID?: string
    readonly action?: ButtonLike
  }): ReactNode =>
    createElement(
      'div',
      { 'data-testid': testID },
      createElement('span', null, title),
      createElement('span', null, body),
      action === undefined ? null : button(action),
    ),
  ErrorState: ({
    title,
    body,
    onRetry,
    testID,
  }: {
    readonly title: string
    readonly body?: string
    readonly onRetry?: () => void
    readonly testID?: string
  }): ReactNode =>
    createElement(
      'div',
      { 'data-testid': testID },
      createElement('span', null, title),
      createElement('span', null, body),
      createElement(Pressable, { onPress: onRetry }, createElement('span', null, 'Retry')),
    ),
  StatTile: ({
    label,
    value,
    children,
  }: Children & { readonly label: string; readonly value: string }): ReactNode =>
    createElement(
      'div',
      { 'data-tile': label },
      createElement('span', null, label),
      createElement('span', null, value),
      children,
    ),
  SearchField: ({
    value,
    onChange,
    testID,
    placeholder,
  }: {
    readonly value: string
    readonly onChange: (text: string) => void
    readonly testID?: string
    readonly placeholder?: string
  }): ReactNode =>
    createElement('input', {
      value,
      placeholder,
      'data-testid': testID,
      onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    }),
  FormSheet: ({
    visible,
    title,
    fields,
    values,
    onChange,
    serverErrors,
    onSubmit,
    testID,
  }: FormSheetLike): ReactNode =>
    visible
      ? createElement(
          'div',
          { role: 'dialog', 'aria-label': title, 'data-testid': testID },
          fields.map((field) =>
            createElement('input', {
              key: field.id,
              value: values[field.id] ?? '',
              'data-testid': `${testID ?? 'form'}-${field.id}`,
              onChange: (event: { target: { value: string } }) =>
                onChange(field.id, event.target.value),
            }),
          ),
          fields.map((field) => createElement('span', { key: field.id }, serverErrors?.[field.id])),
          createElement(
            Pressable,
            { onPress: onSubmit, testID: `${testID ?? 'form'}-save` },
            createElement('span', null, 'Save'),
          ),
        )
      : null,
  FilterChip: ({
    label,
    onPress,
  }: {
    readonly label: string
    readonly onPress: () => void
  }): ReactNode => createElement(Pressable, { onPress }, createElement('span', null, label)),
  SegmentedControl: ({
    options,
    value,
    onChange,
  }: {
    readonly options: readonly { readonly value: string; readonly label: string }[]
    readonly value: string
    readonly onChange: (value: string) => void
  }): ReactNode =>
    createElement(
      'div',
      { 'data-value': value },
      options.map((option) =>
        createElement(
          Pressable,
          { key: option.value, onPress: () => onChange(option.value) },
          createElement('span', null, option.label),
        ),
      ),
    ),
}

/** The real English catalogue, so a spec reads the same sentences a person does. */
export const ENGLISH: Readonly<Record<string, string>> = en
