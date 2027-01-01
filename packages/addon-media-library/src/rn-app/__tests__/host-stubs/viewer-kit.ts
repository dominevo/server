/**
 * A stand-in for the host's `@dominevo/viewer-kit` (kit 4), for the plugin's specs: the data and
 * shell hooks run against `fakeHost`, the components are plain DOM. The host provides the real kit.
 */
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { fakeHost, type HeaderClaim } from './fake-host.js'

/** The shell bar's inset (host API 8). Absent by default, like a host 7 viewer; a spec sets it. */
export let useKitBottomInset: (() => number) | undefined
export function setKitBottomInset(hook: (() => number) | undefined): void {
  useKitBottomInset = hook
}

/** How many sections the bar takes (host API 26). Absent by default, like an older viewer; a spec sets it. */
export let KIT_MAX_APP_SECTIONS: number | undefined
export function setKitMaxAppSections(max: number | undefined): void {
  KIT_MAX_APP_SECTIONS = max
}

export const matchesQuery = (text: string, query: string): boolean =>
  text.toLowerCase().includes(query.trim().toLowerCase())

type FuzzySearch = <T>(
  items: readonly T[],
  query: string,
  textOf: (item: T) => string | readonly (string | null | undefined)[],
) => readonly T[]
/** The kit has it from host API 33 on. */
export let fuzzySearch: FuzzySearch | undefined
export function setKitFuzzySearch(search: FuzzySearch | undefined): void {
  fuzzySearch = search
}

export const useKitLanguage = (): { readonly preference: string; readonly resolved: string } => ({
  preference: 'en',
  resolved: 'en',
})
export const useKitMediaOrigin = (): {
  readonly origin: string | null
  readonly ready: boolean
  readonly reportFailure: () => void
} => fakeHost.mediaOrigin
/** Host API 9: the per-hub, per-person store, here one map on the fake host. */
export const useKitStorage = (
  namespace: string,
): {
  readonly ready: boolean
  readonly getItem: (key: string) => Promise<string | null>
  readonly setItem: (key: string, value: string) => Promise<void>
  readonly removeItem: (key: string) => Promise<void>
} =>
  useMemo(
    () => ({
      ready: true,
      getItem: async (key) => fakeHost.kitStorage.get(`${namespace}/${key}`) ?? null,
      setItem: async (key, value) => {
        fakeHost.kitStorage.set(`${namespace}/${key}`, value)
      },
      removeItem: async (key) => {
        fakeHost.kitStorage.delete(`${namespace}/${key}`)
      },
    }),
    [namespace],
  )
/** Host API 10: only the registered name is read by this app. */
export const useKitPushStatus = (): { readonly deviceName: string | null } => ({
  deviceName: fakeHost.deviceName,
})
export const useAuthHeaders = (): ((url: string) => undefined) => () => undefined

const unanswered = Symbol('unanswered')
function answer(method: string, input: Readonly<Record<string, unknown>>): unknown {
  const entry: unknown = fakeHost.hub[method]
  if (entry === undefined) return unanswered
  return typeof entry === 'function'
    ? (entry as (i: Readonly<Record<string, unknown>>) => unknown)(input)
    : entry
}

export const useCapClient = (): {
  readonly query: (
    cap: string,
    method: string,
    input?: Readonly<Record<string, unknown>>,
  ) => Promise<unknown>
  readonly mutate: (
    cap: string,
    method: string,
    input: Readonly<Record<string, unknown>>,
  ) => Promise<unknown>
} =>
  useMemo(
    () => ({
      query: async (cap, method, input = {}) => {
        const value = answer(`${cap}.${method}`, input)
        return value === unanswered ? null : value
      },
      mutate: async (cap, method, input) => {
        fakeHost.mutations.push({ method, input })
        const value = answer(`${cap}.${method}`, input)
        return value === unanswered ? null : value
      },
    }),
    [],
  )

const claim = (spec: HeaderClaim): void => {
  fakeHost.header = spec
  if (!fakeHost.claims.includes(spec)) fakeHost.claims.push(spec)
}
/** Like the host: keyed on the spec's fields, so `actions` must keep its identity or the bar is re-claimed. */
export function useKitShellHeader(spec: HeaderClaim | null): void {
  const present = spec !== null
  const { form, title, overlay, actions } = spec ?? {}
  const shellSpec = useMemo<HeaderClaim>(
    () => ({
      ...(form !== undefined ? { form } : {}),
      ...(title !== undefined ? { title } : {}),
      ...(overlay !== undefined ? { overlay } : {}),
      ...(actions !== undefined ? { actions } : {}),
    }),
    [form, title, overlay, actions],
  )
  useEffect(() => {
    if (!present) return undefined
    claim(shellSpec)
    return () => {
      if (fakeHost.header === shellSpec) fakeHost.header = null
    }
  }, [present, shellSpec])
}
export function useKitShellImmersive(on: boolean): void {
  useEffect(() => {
    if (!on) return undefined
    fakeHost.immersive = true
    return () => {
      fakeHost.immersive = false
    }
  }, [on])
}
export const useKitShellTopInset = (): number => 0
export function useHostBack(handler: () => boolean): void {
  fakeHost.hostBack = handler
}

export const useConfirm = (): ((o: {
  readonly title: string
  readonly message?: string
}) => Promise<boolean>) =>
  useCallback(async (o) => {
    fakeHost.confirms.push({ title: o.title })
    fakeHost.confirmMessage = o.message ?? null
    return fakeHost.confirmAnswer
  }, [])

export const useNotice = (): ((o: {
  readonly title: string
  readonly message?: string
  readonly dismissLabel?: string
}) => void) =>
  useCallback((o) => {
    fakeHost.notices.push({
      title: o.title,
      dismissLabel: o.dismissLabel ?? null,
      ...(o.message === undefined ? {} : { message: o.message }),
    })
  }, [])

export const haptics = {
  tap: (): void => undefined,
  action: (): void => undefined,
  detent: (): void => undefined,
  result: (): void => undefined,
}
const log =
  (level: string) =>
  (_tag: string, message: string, data?: unknown): void => {
    fakeHost.logs.push({ level, message, data })
  }
export const logger = {
  debug: log('debug'),
  info: log('info'),
  warn: log('warn'),
  error: log('error'),
}
export const kitOrientation = {
  unlock: async (): Promise<void> => undefined,
  lockPortrait: async (): Promise<void> => undefined,
}

export const useKitTheme = (): {
  readonly mode: 'dark'
  readonly colors: Record<string, string>
} => ({ mode: 'dark', colors: new Proxy({}, { get: () => '#808080' }) })

interface Kids {
  readonly children?: ReactNode
  readonly testID?: string
}
const div = (p: Kids): ReturnType<typeof createElement> =>
  createElement('div', { 'data-testid': p.testID }, p.children)

export const Icon = (p: { readonly name: string }): ReturnType<typeof createElement> =>
  createElement('i', { 'data-icon': p.name })
/**
 * The kit's box fills its parent and takes no room: one given a size of its own lies over what is
 * around it. It says here whether it was given a style, so a spec can refuse that.
 */
export const SkeletonBox = (p: { readonly style?: unknown }): ReturnType<typeof createElement> =>
  createElement('div', { 'data-skeleton': p.style === undefined ? 'fills' : 'styled' })
export const GlassSurface = div
/** The kit's screen scroller (host API 13): a plain container here. */
export const KitScreenScroll = div
export const Section = (p: Kids & { readonly title?: string }): ReturnType<typeof createElement> =>
  createElement('section', null, p.title, p.children)
export const SheetHeader = (p: {
  readonly title?: string
  readonly actions?: ReactNode
  readonly onClose?: () => void
  readonly closeLabel?: string
}): ReturnType<typeof createElement> =>
  createElement(
    'h2',
    null,
    p.title,
    p.actions,
    p.onClose === undefined
      ? null
      : createElement('button', {
          type: 'button',
          'aria-label': p.closeLabel,
          onClick: p.onClose,
        }),
  )

/** The icon button of a sheet header (host API 24). Absent by default, like an older viewer; a spec sets it. */
export let SheetIconButton: typeof KitSheetIconButton | undefined
export function setKitSheetIconButton(present: boolean): void {
  SheetIconButton = present ? KitSheetIconButton : undefined
}
function KitSheetIconButton(p: {
  readonly icon: string
  readonly label: string
  readonly onPress: () => void
  readonly disabled?: boolean
  readonly testID?: string
}): ReturnType<typeof createElement> {
  return createElement('button', {
    type: 'button',
    'data-testid': p.testID,
    'data-kit': 'sheet-icon-button',
    'aria-label': p.label,
    disabled: p.disabled,
    onClick: p.onPress,
  })
}
/** The card says the style it was given, so a spec can refuse a height of its own. */
export const SheetModal = (
  p: Kids & {
    readonly visible?: boolean
    readonly sheetStyle?: unknown
    readonly scrimColor?: string
  },
): ReturnType<typeof createElement> | null =>
  p.visible === false
    ? null
    : createElement(
        'div',
        {
          'data-testid': p.testID,
          'data-sheet-style': JSON.stringify(p.sheetStyle ?? null),
          'data-scrim': p.scrimColor,
        },
        p.children,
      )
export const PickerSheet = (
  p: Kids & { readonly headerRight?: ReactNode },
): ReturnType<typeof createElement> =>
  createElement('div', { 'data-testid': p.testID }, p.headerRight, p.children)
export const StatusPill = (p: {
  readonly status: string
  readonly label?: string
}): ReturnType<typeof createElement> =>
  createElement('span', { 'data-status': p.status }, p.label ?? p.status)

/** The window width from which the kit lays a page out wide. */
export const KIT_WIDE_BREAKPOINT = 900
export const FilterChips = (p: {
  readonly options: readonly { readonly id: string; readonly label: string }[]
  readonly selected: readonly string[]
  readonly onChange: (selected: readonly string[]) => void
  readonly testID?: string
}): ReturnType<typeof createElement> =>
  createElement(
    'div',
    { 'data-testid': p.testID },
    p.options.map((option) =>
      createElement(
        'button',
        {
          key: option.id,
          type: 'button',
          'aria-pressed': p.selected.includes(option.id),
          'data-testid': `${p.testID ?? 'chips'}-${option.id}`,
          onClick: () =>
            p.onChange(
              p.selected.includes(option.id)
                ? p.selected.filter((id) => id !== option.id)
                : [...p.selected, option.id],
            ),
        },
        option.label,
      ),
    ),
  )
export const EmptyState = (p: {
  readonly title: string
  readonly body?: string
  readonly icon?: string
  readonly action?: { readonly label: string; readonly onPress: () => void }
}): ReturnType<typeof createElement> =>
  createElement(
    'div',
    { 'data-empty': p.icon ?? '' },
    createElement('p', null, p.title),
    p.body === undefined ? null : createElement('p', null, p.body),
    p.action === undefined
      ? null
      : createElement('button', { type: 'button', onClick: p.action.onPress }, p.action.label),
  )

/** One chip of a filter bar (host API 24). Absent by default, like an older viewer; a spec sets it. */
export let FilterChip: typeof KitChip | undefined
export function setKitFilterChip(present: boolean): void {
  FilterChip = present ? KitChip : undefined
}
function KitChip(p: {
  readonly label: string
  readonly active: boolean
  readonly onPress: () => void
}): ReturnType<typeof createElement> {
  return createElement(
    'button',
    { type: 'button', 'aria-pressed': p.active, onClick: p.onPress },
    p.label,
  )
}

/** The kit's settings row (host API 21); a spec takes it away to stand for an older viewer. */
export let Row: typeof KitRow | undefined = KitRow
export function setKitRow(present: boolean): void {
  Row = present ? KitRow : undefined
}
function KitRow(p: {
  readonly label: string
  readonly description?: string
  readonly value?: string
  readonly right?: ReactNode
  readonly disabled?: boolean
  readonly onPress?: () => void
  readonly testID?: string
}): ReturnType<typeof createElement> {
  return createElement(
    'button',
    { type: 'button', 'data-testid': p.testID, disabled: p.disabled, onClick: p.onPress },
    createElement('b', null, p.label),
    createElement('small', null, p.description),
    createElement('span', null, p.right ?? p.value),
  )
}

interface ReorderProps {
  readonly rows: readonly {
    readonly id: string
    readonly label: string
    readonly value?: string
    readonly onPress?: () => void
  }[]
  readonly onReorder: (ids: string[]) => void
}
/** Each row with its "move up", as a screen reader has it on the kit's handle. */
function KitReorderList(p: ReorderProps): ReturnType<typeof createElement> {
  const ids = p.rows.map((row) => row.id)
  const up = (at: number): string[] =>
    ids.map((id, i) => (i === at - 1 ? (ids[at] ?? id) : i === at ? (ids[at - 1] ?? id) : id))
  return createElement(
    'ol',
    null,
    p.rows.map((row, index) =>
      createElement(
        'li',
        { key: row.id, 'data-testid': `reorder-${row.id}` },
        createElement('button', { type: 'button', onClick: row.onPress }, row.label),
        createElement('span', null, row.value),
        index === 0
          ? null
          : createElement(
              'button',
              { type: 'button', onClick: () => p.onReorder(up(index)) },
              `Move up ${row.label}`,
            ),
      ),
    ),
  )
}
/** Host API 38. Absent by default, like an older viewer; a spec sets it. */
export let ReorderList: typeof KitReorderList | undefined
export function setKitReorderList(present: boolean): void {
  ReorderList = present ? KitReorderList : undefined
}
interface FrameProps {
  readonly tabs?: readonly StubFrameTab[]
}
interface StubFrameTab {
  readonly id: string
  readonly label: string
  readonly render: () => ReturnType<typeof createElement>
}
function KitSettingsFrame({ tabs = [] }: FrameProps): ReturnType<typeof createElement> {
  const names = tabs.map(({ label }) => label).join(',')
  return createElement('div', { 'data-testid': 'kit-frame', 'data-tabs': names }, tabs[0]?.render())
}
/** Host API 39. Absent by default, like an older viewer; a spec sets it. */
export let SettingsFrame: typeof KitSettingsFrame | undefined
export function setKitSettingsFrame(present: boolean): void {
  SettingsFrame = present ? KitSettingsFrame : undefined
}
export const SaveDiscardBar = (p: {
  readonly onSave: () => void
  readonly onDiscard: () => void
}): ReturnType<typeof createElement> =>
  createElement(
    'div',
    null,
    createElement('button', { type: 'button', onClick: p.onSave }, 'Save'),
    createElement('button', { type: 'button', onClick: p.onDiscard }, 'Discard'),
  )
export const KEEP_SECRET = { kind: 'keep' } as const
export const SecretField = (p: {
  readonly label: string
  readonly isSet: boolean
  readonly stored?: unknown
  readonly change: { readonly kind: string; readonly value?: string }
  readonly onChange: (change: { readonly kind: string; readonly value?: string }) => void
}): ReturnType<typeof createElement> =>
  createElement(
    'div',
    null,
    createElement(
      'span',
      { 'data-testid': 'secret-stored', 'data-stored': JSON.stringify(p.stored) },
      p.isSet ? 'Set' : 'Not set',
    ),
    createElement('input', {
      'aria-label': p.label,
      value: p.change.value ?? '',
      onChange: (e: { readonly target: { readonly value: string } }) =>
        p.onChange(e.target.value === '' ? KEEP_SECRET : { kind: 'set', value: e.target.value }),
    }),
    p.isSet
      ? createElement(
          'button',
          { type: 'button', onClick: () => p.onChange({ kind: 'clear' }) },
          'Clear',
        )
      : null,
  )

export const MenuRow = (p: {
  readonly label: string
  readonly selected?: boolean
  readonly disabled?: boolean
  readonly onPress: () => void
  readonly testID?: string
  readonly leading?: ReactNode
  readonly trailing?: ReactNode
}): ReturnType<typeof createElement> =>
  createElement(
    'button',
    {
      type: 'button',
      'data-testid': p.testID,
      'aria-selected': p.selected,
      disabled: p.disabled,
      onClick: p.onPress,
    },
    p.leading,
    p.label,
    p.trailing,
  )

export const ToggleRow = (p: {
  readonly label: string
  readonly description?: string
  readonly value: boolean
  readonly disabled?: boolean
  readonly detail?: ReactNode
  readonly onValueChange: (v: boolean) => void
}): ReturnType<typeof createElement> =>
  createElement(
    'button',
    {
      type: 'button',
      role: 'switch',
      'aria-checked': p.value,
      'aria-label': p.label,
      disabled: p.disabled,
      onClick: () => p.onValueChange(!p.value),
    },
    createElement('span', null, p.label),
    createElement('small', null, p.description),
    p.detail,
  )
export const SelectRow = <T extends string | number>(p: {
  readonly label: string
  readonly value?: T
  readonly onPress?: () => void
  readonly options?: readonly {
    readonly value: T
    readonly label: string
    readonly detail?: string
  }[]
  readonly onChange?: (value: T) => void
}): ReturnType<typeof createElement> =>
  createElement(
    'div',
    { 'data-select': p.label, 'data-value': p.value },
    createElement('button', { type: 'button', onClick: p.onPress }, p.label),
    (p.options ?? []).map((option) =>
      createElement(
        'button',
        { key: option.value, type: 'button', onClick: () => p.onChange?.(option.value) },
        option.label,
        option.detail === undefined ? null : createElement('small', null, option.detail),
      ),
    ),
  )

/** The hub's verdict on the signed-in user (`auth.me`), driven by a spec through `fakeHost.isAdmin`. */
export const useKitIsAdmin = (): boolean => fakeHost.isAdmin

/**
 * Stand-in for the kit's schema form: it records the target it was asked to render and, as the kit's,
 * keeps what was typed in its own state until it is taken away.
 */
export const SettingsSchemaForm = (p: {
  readonly addonId: string
  readonly cap: string
  readonly scope?: string
  readonly sectionIds?: readonly string[]
}): ReturnType<typeof createElement> => {
  const [draft, setDraft] = useState('')
  return createElement(
    'div',
    {
      'data-testid': 'settings-schema-form',
      'data-addon': p.addonId,
      'data-cap': p.cap,
      'data-scope': p.scope ?? 'cluster',
      'data-sections': p.sectionIds?.join(',') ?? 'all',
    },
    createElement('input', {
      'aria-label': `draft ${p.sectionIds?.join(',') ?? 'all'}`,
      value: draft,
      onChange: (e: { readonly target: { readonly value: string } }) => setDraft(e.target.value),
    }),
  )
}

interface StubSection {
  readonly id: string
  readonly label: string
  readonly icon: string
  readonly render: () => ReturnType<typeof createElement>
}
type StubAction = NonNullable<HeaderClaim['actions']>[number]
const SettingsAction = createContext<StubAction | null>(null)
/** The kit's: an action only where the bar has no room for the settings handed to it. */
export const useAppSectionsSettingsAction = (): StubAction | null => useContext(SettingsAction)

export const SearchField = (p: {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly placeholder?: string
  readonly testID?: string
}): ReturnType<typeof createElement> =>
  createElement('input', {
    'data-testid': p.testID,
    placeholder: p.placeholder,
    value: p.value,
    onChange: (e: { readonly target: { readonly value: string } }) => p.onChange(e.target.value),
  })
export const SegmentedTabs = (p: {
  readonly options: readonly { readonly id: string; readonly label: string }[]
  readonly value: string
  readonly onChange: (id: string) => void
  readonly testID?: string
}): ReturnType<typeof createElement> =>
  createElement(
    'div',
    { 'data-testid': p.testID },
    p.options.map((option) =>
      createElement(
        'button',
        {
          key: option.id,
          type: 'button',
          role: 'tab',
          'aria-selected': option.id === p.value,
          onClick: () => p.onChange(option.id),
        },
        option.label,
      ),
    ),
  )

/** The active section per `stateKey`, kept for the process (the kit's `restoreActiveSection`). */
export const restoredSections = new Map<string, string>()

/** The kit's section selector: a tab per section, the active one rendered; it records what it was given. */
export function AppSections(p: {
  readonly sections: readonly StubSection[]
  readonly initial?: string
  readonly stateKey?: string
  readonly onChange?: (id: string) => void
  readonly settings?: { readonly render?: () => ReturnType<typeof createElement> }
}): ReturnType<typeof createElement> {
  // the kit of an older viewer drops what its bar has no room for
  if (p.sections.length > (KIT_MAX_APP_SECTIONS ?? 4)) throw new Error('too many sections')
  // the kit's `resolveActive`: the section remembered for this `stateKey` beats `initial`
  const key = p.stateKey ?? 'app'
  const [active, setActive] = useState(restoredSections.get(key) ?? p.initial ?? p.sections[0]?.id)
  fakeHost.appSections = {
    ids: p.sections.map((s) => s.id),
    labels: p.sections.map((s) => s.label),
    icons: p.sections.map((s) => s.icon),
    initial: p.initial ?? null,
  }
  // the bar holds five entries, and six from host API 32 on (the kit then takes six sections too)
  const barEntries = (KIT_MAX_APP_SECTIONS ?? 4) >= 6 ? 6 : 5
  const hasSettings = p.settings?.render !== undefined
  const settingsInBar = hasSettings && p.sections.length + 1 <= barEntries
  const openSettings = useMemo<StubAction | null>(
    () =>
      hasSettings && !settingsInBar
        ? {
            id: 'app-settings',
            icon: 'settings',
            label: 'Settings',
            onPress: () => setActive('settings'),
          }
        : null,
    [hasSettings, settingsInBar],
  )
  const page =
    active === 'settings'
      ? p.settings?.render?.()
      : p.sections.find((s) => s.id === active)?.render()
  return createElement(
    'div',
    { 'data-testid': 'app-sections' },
    createElement(
      'nav',
      null,
      [...p.sections, ...(settingsInBar ? [{ id: 'settings', label: 'Settings' }] : [])].map((s) =>
        createElement(
          'button',
          {
            key: s.id,
            role: 'tab',
            onClick: () => {
              setActive(s.id)
              restoredSections.set(key, s.id)
              p.onChange?.(s.id)
            },
          },
          s.label,
        ),
      ),
    ),
    createElement(SettingsAction.Provider, { value: openSettings }, page),
  )
}

/**
 * The notification rules of the apps (host API 29) and what their pages are made of. Absent by default,
 * like an older viewer; a spec sets them BEFORE it imports the screen, which reads the kit once.
 */
export let useAppRules: ((options: unknown) => unknown) | undefined
export let useRuleTargetsText: (() => typeof targetsText) | undefined
export let RuleForm: typeof KitRuleForm | undefined
export let Selector: typeof KitSelector | undefined
export let ErrorState: typeof KitErrorState | undefined
export function setKitAppRules(hook: ((options: unknown) => unknown) | undefined): void {
  const present = hook !== undefined
  useAppRules = hook
  useRuleTargetsText = present ? () => targetsText : undefined
  RuleForm = present ? KitRuleForm : undefined
  Selector = present ? KitSelector : undefined
  ErrorState = present ? KitErrorState : undefined
}

interface StubTarget {
  readonly id: string
  readonly label: string
  readonly enabled?: boolean
}
function targetsText(
  targets: { readonly kind: string; readonly ids?: readonly string[] },
  options: readonly StubTarget[] | null,
  _isMine: boolean,
  known?: readonly StubTarget[],
): { readonly text: string; readonly goneIds: readonly string[]; readonly sendsNothing?: true } {
  const ids = targets.ids ?? []
  const nameOf = (id: string): string => options?.find((option) => option.id === id)?.label ?? id
  const reaches =
    known === undefined || known.some(({ id, enabled }) => ids.includes(id) && enabled !== false)
  return {
    text: ids.map(nameOf).join(', '),
    goneIds: [],
    ...(ids.length === 0 || !reaches ? { sendsNothing: true } : {}),
  }
}

/** The sheet of one rule: it says which rule it was given, and saves the draft a spec hands to it. */
function KitRuleForm(p: {
  readonly rule: { readonly enabled: boolean; readonly config: unknown } | null
  readonly words?: { readonly editTitle?: string }
  readonly onSave: (draft: {
    readonly name: string
    readonly enabled: boolean
    readonly config: Readonly<Record<string, unknown>>
  }) => Promise<unknown>
  readonly onClose: () => void
}): ReturnType<typeof createElement> {
  return createElement(
    'form',
    { 'data-testid': 'rule-form', 'data-config': JSON.stringify(p.rule?.config ?? null) },
    createElement('h2', null, p.words?.editTitle),
    createElement(
      'button',
      {
        type: 'button',
        onClick: () =>
          void p
            .onSave({ name: 'x', enabled: p.rule?.enabled ?? true, config: { extra: 14 } })
            .then(p.onClose),
      },
      'Save sheet',
    ),
  )
}

interface StubChoice {
  readonly value: string
  readonly label: string
}
/** The list of choices, drawn while open; `Close list` stands for the tap outside. */
function KitSelector(p: {
  readonly kind: 'single' | 'multi'
  readonly value: string | null | readonly string[]
  readonly options?: readonly StubChoice[]
  readonly groups?: readonly { readonly title: string; readonly options: readonly StubChoice[] }[]
  readonly onChange: (value: string | readonly string[]) => void
  readonly open?: boolean
  readonly onOpenChange?: (open: boolean) => void
  readonly testID?: string
}): ReturnType<typeof createElement> | null {
  if (p.open !== true) return null
  const held = Array.isArray(p.value) ? p.value : [p.value]
  const choices = p.options ?? p.groups?.flatMap(({ options }) => options) ?? []
  const pick = (value: string): void => {
    if (p.kind === 'single') {
      p.onChange(value)
      p.onOpenChange?.(false)
      return
    }
    p.onChange(held.includes(value) ? held.filter((id) => id !== value) : [...held, value])
  }
  return createElement(
    'div',
    { 'data-testid': p.testID },
    p.groups?.map(({ title }) => createElement('h3', { key: title }, title)),
    choices.map(({ value, label }) =>
      createElement(
        'button',
        {
          key: value,
          type: 'button',
          role: 'option',
          'aria-selected': held.includes(value),
          onClick: () => pick(value),
        },
        label,
      ),
    ),
    createElement(
      'button',
      { type: 'button', onClick: () => p.onOpenChange?.(false) },
      'Close list',
    ),
  )
}

function KitErrorState(p: {
  readonly title: string
  readonly body?: string
  readonly onRetry?: () => void
  readonly testID?: string
}): ReturnType<typeof createElement> {
  return createElement(
    'div',
    { 'data-testid': p.testID },
    p.title,
    p.body,
    createElement('button', { type: 'button', onClick: p.onRetry }, 'Retry'),
  )
}
