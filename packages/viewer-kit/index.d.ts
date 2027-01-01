/**
 * `@dominevo/viewer-kit`: the TYPES of the viewer's plugin host API. Types only, no runtime code.
 *
 * An addon's React Native app imports `@dominevo/viewer-kit`; the viewer shell provides the real
 * module at runtime from its module registry (`viewer/src/plugins/host-modules.ts`), so nothing of
 * it is bundled. This file is the single declaration of that surface; it replaces the ambient
 * `declare module '@dominevo/viewer-kit'` each addon used to copy.
 *
 * Source of truth: the viewer's `src/plugins/viewer-kit.ts` and its plugin host API page. Every
 * value export below is a name the host registers, and `scripts/check-viewer-kit-parity.ts` fails
 * when the two lists or the `HOST_API` numbers differ. A type or props interface the host does not
 * export by name is declared here only to describe a signature; it is not a runtime name.
 */
import type { ComponentType, ReactElement, ReactNode, RefObject } from 'react'
import type { LayoutChangeEvent, ScrollViewProps, StyleProp, TextStyle, ViewProps, ViewStyle } from 'react-native'

/** The host API version this package describes (`HOST_API` in the viewer's `host-registry.ts`). A bundle declares `hostApi <= 40`. Host API 5 adds the `react-native-webview` host module (native only; absent on the web, where a bundle must name that) and the admin building blocks at the end of this file. Host API 6 adds no module id: only additive kit props (`icon`, `logo`, `note`, `mediaType`, FormSheet field kinds). Host API 7 adds `Timeline`, `useMediaDownload` and `MediaViewer`. Host API 9 adds no module id: `useKitStorage`, `SegmentedTabs` `onClose` / `onAdd`, `KIT_WIDE_BREAKPOINT`, `AppSections` `persistent`, `useKitBottomInset`, `useKitKeepFrame` / `useKitFrameActive` and the toolbar title press. Host API 10 adds no module id: `useKitPushStatus`, `useKitSendTestPush` and `useKitLaunchParams`, each detected by presence so a bundle still loads on an older host. Host API 13 adds no module id: `KitScreenScroll`, the screen-level ScrollView that clears the bottom bar. Host API 14 adds no module id: `Selector`, the viewer's one sheet / popover selector, detected by presence so a bundle still loads on a host at 13. Host API 15 adds no module id: `useKitSharedFiles`, the files a person sent to an app from the system share sheet. Host API 16 adds no module id: `useKitShareMedia` and the additive `Timeline` props `thumbRow`, `zoomControls` and `onLongPressEntry`. Host API 17 adds no module id: `useKitSendTestCall` and the group of the test push input. Host API 18 adds no module id: `useKitTestTargets` and an optional `serverId` on the test push and test call inputs, detected by presence. Host API 20 renames the group of the test push input to `groupId` and its refusal reason to `group-not-found`; an older host ignores `groupId` and sends the plain test. Host API 19 adds no module id: `MediaGallery`, the media gallery of one notification, with `ActionButton`, `FileTile` and the gallery helpers, detected by presence. Host API 21 adds no module id: the generic pieces of a shell app (`Button`, `ProgressStrip`, `SaveDiscardBar`, `Row`, `ProgressRing`, `OptionRow`, `useKitNetwork`, larger type sizes and three category colours), each detected by presence. Host API 22 adds no module id: `useKitFiles`, a file store for text per app, hub and user, detected by presence. Host API 23 adds no module id: `useSpeechOutput` and `useSpeechInput`; speech also needs a native release, so a bundle checks the export exists and does not declare 23 for it. Host API 24 adds no module id: the pieces a calendar and an intercom app need (`TimeGrid`, `SwatchGrid`, `TextField`, `SegmentedControl`, `ActionSheet`, `ErrorState`, `FilterChip`, `SheetIconButton`, layout tokens, `useDateLocale`, `useKitWideDetailLayout`, `useKitFeature`, `useKitHubStorage`, `useKitOpenHostScreen`, `useKitWalkie`), plus `retry` on `useCapQuery`, `vars` on `useT` and `fill` / `testID` on `EmptyState`, each detected by presence. Host API 25 adds no module id: `useKitCatalog` (an app's own texts), `useKitFeatureRetry` and `KIT_THEME`, and `useKitLaunchParams` hands a new object at every open, each detected by presence. Host API 26 adds no module id: `AppSections` takes five sections where it took four, detected by `(KIT_MAX_APP_SECTIONS ?? 4) >= 5`. Host API 27 adds no module id: `useKitAi`, the shell's assistant, detected by presence. Host API 28 adds no module id: `useKitKeepKeys` and `KIT_KEEPABLE_KEYS`, for a surface that needs keys the desktop window's menu takes, detected by presence. Host API 29 adds no module id: the notification rules of the apps (`AppRulesPage`, `RuleForm`, `useAppRules`, `useRuleTargetsText`, `changeOutcome`), each detected by presence. Host API 30 adds no module id: what the hub knows of the destinations a rule names (`knownTargets`, `enabled` on a target option), and a last parameter for it in `RuleTargetsText`; an older host ignores the parameter. Host API 31 adds no module id: `KitPdfView`, the plain mode of `LogView` with `plainLogLines` / `appendLogText` / `prependLogText`, `shareTemporary` and `canShare` on `useKitShareMedia`, and the props `imageCache`, `fitStage` and `zoomImage` of `MediaViewer`, `maxBarActions` of `ScreenToolbar` and `onSubmit` of `SearchField`; the exports and the two methods are detected by presence, the props are ignored by an older host. Host API 32 adds no module id: the bar of `AppSections` holds six entries, Settings included, and `useAppSectionsSettingsPlacement` says where Settings is. Host API 33 adds no module id: a forgiving search (`fuzzySearch`, `fuzzyScore`), the bar of a choice (`SelectionBar`) and a row that is swiped (`SwipeRow`, `swipeAccessibility`), each detected by presence, and the props `selection` and `swipeActions` of `DataListRow`, `leading` of the chips, `busy` and `inline` of `ActionButton`, ignored by an older host. Host API 34 adds no module id: `useKitOpenDevice`, detected by presence. Host API 35 adds no module id: `useKitPlace`, detected by presence. Host API 36 adds no module id: `KIT_FILES_END_WITH_PERSON`, the files of an app follow the person, and `useKitImages`, `chatChoices` of `useKitAi` with `choice`, `conversation`, `ext` and `onLine` of a chat, each detected by presence. Host API 37 adds the `react-native-svg` host module (iOS, Android and the web) and what an app needs to draw its own controls: `useKitValueDrag`, `ClimateDial`, `fill` of `Sparkline`, the tone `heat`, `radius.tile` and `sky` of the theme, and a `KitScreenScroll` that stands still while a control is dragged; and what an app needs for live values: `useKitDeviceChanges`, `useKitHubConnection`, `KitCameraPicture`, `KitRemotePad`, and `signal`, `deadlineMs` and a `failure` on `useCapClient().mutate`. The exports and the theme values are detected by presence (the options of `mutate` came with `useKitDeviceChanges`); a bundle that imports `react-native-svg` at the top declares `hostApi: 37`. Host API 38 adds no module id: `ReorderList`, detected by presence, and the prop `fieldKeys` of `SettingsSchemaForm` and of `settings.schema` of `AppSections`. An older host ignores `fieldKeys` and draws every field of the picked sections, so a bundle that depends on it declares `hostApi: 38`. Host API 39 adds no module id: `SettingsFrame` and `useSettingsDraft`, each detected by presence; `tabs` of `AppSections` `settings` (an older host ignores it and draws `render` and `schema`), `dot` of `SegmentedTabs` and `stored` of `SecretField`, ignored by an older host; and a `KitScreenScroll` that ends above the keyboard and keeps the Save / Discard bar of a form at its bottom. Host API 40 adds no module id: `KitEditGrid`, tiles a person arranges by a held drag and a corner, and `KIT_EDIT_GRID_HOLD_MS`, each detected by presence, and `look` of `SelectionBar`, ignored by an older host. Some additions came without a number of their own and are marked where they are declared: `availabilityDetail` of `useSpeechInput`, `chat` of `useKitAi`, four `Row` props and the `heat` colours. Type only: the host exports no such value. */
export type HOST_API = 40

// --- theme -------------------------------------------------------------------------------------

export type ThemeMode = 'dark' | 'light'

export interface ColorTokens {
  readonly primary: string
  readonly primaryForeground: string
  readonly background: string
  readonly backgroundElevated: string
  readonly surface: string
  readonly surfaceHover: string
  readonly border: string
  readonly borderSubtle: string
  readonly foreground: string
  readonly foregroundMuted: string
  readonly foregroundSubtle: string
  readonly foregroundDisabled: string
  readonly success: string
  readonly warning: string
  readonly danger: string
  readonly info: string
  readonly successFill: string
  readonly successOn: string
  readonly warningFill: string
  readonly warningOn: string
  readonly dangerFill: string
  readonly dangerOn: string
  readonly infoFill: string
  readonly infoOn: string
  /** A climate unit that is heating: a magenta, apart from the accent and from the alarm red. Added after host API 28 without a number of its own: always there from 29, `undefined` on an older host. */
  readonly heat: string
  readonly heatFill: string
  readonly heatOn: string
  readonly primaryFill: string
  readonly primaryOn: string
  readonly neutralFill: string
  readonly neutralOn: string
  readonly live: string
  readonly favourite: string
  /** The dim behind a sheet or a dialog. */
  readonly scrim: string
  readonly onPicture: string
  readonly onMedia: string
  readonly mediaBlack: string
  readonly presence: string
  readonly presenceOff: string
  readonly stationary: string
  /** Host API 21: three generic categories (blue, magenta, stone). The meaning is the app's own: pair each with a word or a shape, never colour alone. Absent on an older host. */
  readonly categoryA: string
  readonly categoryB: string
  readonly categoryC: string
  readonly eventsBackground: string
  readonly eventsCard: string
  readonly eventsRaised: string
  readonly eventsText: string
  readonly eventsMuted: string
  readonly eventsChip: string
  readonly remoteKeyRed: string
  readonly remoteKeyGreen: string
  readonly remoteKeyYellow: string
  readonly remoteKeyBlue: string
}

export interface KitTheme {
  readonly mode: ThemeMode
  readonly colors: ColorTokens
  readonly spacing: {
    readonly xs: 2
    readonly sm: 4
    readonly md: 8
    readonly lg: 12
    readonly xl: 16
    readonly '2xl': 24
    readonly '3xl': 32
  }
  readonly radius: {
    readonly sm: 4
    readonly md: 6
    readonly lg: 8
    readonly xl: 12
    /** Host API 37: a tile of a dashboard, and any card as round as it. Absent on an older host. */
    readonly tile?: 24
    readonly pill: 999
  }
  /** Host API 37: a clear sky, from its top to the horizon, the same in both themes: what is seen behind a blind. Absent on an older host. */
  readonly sky?: { readonly clearTop: string; readonly clearBottom: string }
  readonly typography: {
    /** `xl`, `xxl` and `xxxl` are host API 21 (absent on an older host). */
    readonly size: { readonly xs: 11; readonly sm: 12; readonly md: 14; readonly lg: 16; readonly xl: 20; readonly xxl: 26; readonly xxxl: 30 }
    readonly weight: { readonly regular: '500'; readonly medium: '600'; readonly bold: '700' }
  }
}
export declare function useKitTheme(): KitTheme

// --- hub calls ---------------------------------------------------------------------------------

/** The slice of react-query's `UseQueryResult` a plugin reads. */
export interface KitQueryResult<TData = unknown> {
  readonly data: TData | undefined
  readonly error: Error | null
  readonly isLoading: boolean
  readonly isPending: boolean
  readonly isFetching: boolean
  readonly isError: boolean
  readonly isSuccess: boolean
  readonly status: 'pending' | 'error' | 'success'
  readonly refetch: () => Promise<unknown>
}

export interface KitMutateOptions<TOutput, TInput> {
  readonly onSuccess?: (data: TOutput, variables: TInput) => void
  readonly onError?: (error: Error, variables: TInput) => void
  readonly onSettled?: (data: TOutput | undefined, error: Error | null, variables: TInput) => void
}

/** The slice of react-query's `UseMutationResult` a plugin reads. */
export interface KitMutationResult<TOutput = unknown, TInput = Record<string, unknown>> {
  readonly data: TOutput | undefined
  readonly error: Error | null
  readonly isPending: boolean
  readonly isError: boolean
  readonly isSuccess: boolean
  readonly status: 'idle' | 'pending' | 'error' | 'success'
  readonly mutate: (variables: TInput, options?: KitMutateOptions<TOutput, TInput>) => void
  readonly mutateAsync: (variables: TInput, options?: KitMutateOptions<TOutput, TInput>) => Promise<TOutput>
  readonly reset: () => void
}

export interface CapQueryOpts {
  readonly enabled?: boolean
  readonly staleTimeMs?: number
  readonly refetchIntervalMs?: number
  /** Give up on a call the hub never answers after this long (the query errors instead of hanging). */
  readonly deadlineMs?: number
  /** Keep the previous answer on screen while the next input loads. */
  readonly keepPrevious?: boolean
  /** Host API 24: retries after a failure; `false` shows the error at once. Ignored on an older host. */
  readonly retry?: boolean | number
}

/** A cap read over the hub client. `data` is `null` when the hub has no such cap/method; a failed call is the query's error. `TOutput` is the plugin's own declaration of the cap's answer: the host only carries it. */
export declare function useCapQuery<TOutput = unknown>(cap: string, method: string, input?: object, opts?: CapQueryOpts): KitQueryResult<TOutput>

/** A cap write; rejects with the hub's message. */
export declare function useCapMutation<TInput extends object = Record<string, unknown>, TOutput = unknown>(cap: string, method: string): KitMutationResult<TOutput, TInput>

export interface KitCommandOptions {
  /** Aborting before the command left takes it back (`not-sent`); after, the caller only stops waiting (`unknown`). */
  readonly signal?: AbortSignal
  /** The same, after this long. */
  readonly deadlineMs?: number
}

/**
 * Host API 37. `not-sent`: it did not reach the hub and never will. `refused`: the hub answered with an error, which does
 * not prove the device did nothing (`TIMEOUT`, `INTERNAL_SERVER_ERROR`). `unknown`: it left and no answer says what
 * happened; read the state before asking again.
 */
export type KitCommandFailure = 'not-sent' | 'refused' | 'unknown'

/** The error `useCapClient().mutate` rejects with. An older host sets no `failure`: read an absent one as `unknown`. */
export type KitCommandError = Error & {
  readonly failure?: KitCommandFailure
  /** A refusal's code from the hub (`FORBIDDEN`, `BAD_REQUEST`, …), or `MESSAGE_TOO_LARGE`. It means something only when `failure` is `refused`. */
  readonly code?: string
}

/** The same calls as imperative functions, for `useQueries`, fan-out and writers that are not one hook per call. */
export interface KitCapClient {
  /** A read, like `useCapQuery`'s: `null` when the hub has no such cap/method, a thrown error on failure or deadline. */
  readonly query: (cap: string, method: string, input?: object, opts?: { readonly deadlineMs?: number }) => Promise<unknown>
  /** A command: never held for later, never sent twice. Host API 37: `opts`, and it rejects with a `KitCommandError`; an older host ignores `opts`. */
  readonly mutate: (cap: string, method: string, input?: object, opts?: KitCommandOptions) => Promise<unknown>
}
export declare function useCapClient(): KitCapClient

/** `(path) => absolute URL` on the connected hub; an absolute URL passes through. */
export declare function useHubUrl(): (path: string) => string

/** `(url) => headers` for an Image / Video source: the hub credential the platform needs for that URL, else `undefined`. */
export declare function useAuthHeaders(): (url: string) => Record<string, string> | undefined

// --- identity, language, media ----------------------------------------------------------------

/** The viewer's language setting: the stored preference (`system` | `en` | `it`) and what it resolves to now. Re-renders on change. */
export declare function useKitLanguage(): { preference: string; resolved: string }

/** The height the shell's bottom bar covers of the app body, safe area included; pad a hand-rolled scroller's content by it. Absent on a viewer older than host API 8: guard with `typeof useKitBottomInset === 'function'`. */
export declare const useKitBottomInset: (() => number) | undefined

/** `base` plus the bar `inset`: a scroller's bottom padding. Absent on a viewer older than host API 8. */
export declare const kitScrollBottomPadding: ((base: number, inset: number) => number) | undefined

/** `ScrollView` props, nothing extra. */
export type KitScreenScrollProps = ScrollViewProps

/**
 * A screen-level ScrollView: under `AppSections` it adds the bottom bar's inset to the content's bottom padding (base = `paddingBottom` ?? `paddingVertical` ?? `padding` ?? 0, numbers only), keeps every other style key, and adds 0 outside `AppSections` or with the side rail. Use it for every screen scroller instead of `ScrollView`; a `FlatList` keeps `kitScrollBottomPadding(base, useKitBottomInset())`. Host API 37: it also stands still while a control on it is being dragged. Host API 13: an app that uses it declares `hostApi: 13`.
 */
export declare function KitScreenScroll(props: KitScreenScrollProps): ReactElement

export interface KitSelectorOption {
  readonly value: string
  readonly label: string
  /** Second line under the label. */
  readonly detail?: string
  readonly disabled?: boolean
}

export interface KitSelectorGroup {
  readonly id: string
  readonly title: string
  readonly options: readonly KitSelectorOption[]
}

/** The words a selector draws; pass only the ones the shared words do not fit. */
export interface KitSelectorLabels {
  readonly all: string
  readonly clear: string
  readonly done: string
  readonly searchPlaceholder: string
  readonly noMatches: string
  readonly loading: string
  readonly failed: string
  readonly retry: string
  readonly noOptions: string
}

interface KitSelectorBase {
  /** Title of the sheet, text of the chip. */
  readonly label: string
  /** One flat list … */
  readonly options?: readonly KitSelectorOption[]
  /** … or titled groups. */
  readonly groups?: readonly KitSelectorGroup[]
  /** An unanswered source is not an empty one. */
  readonly state?: 'ready' | 'loading' | 'failed'
  /** `chip` draws the selector's own trigger; `none` leaves it to the caller, which controls `open`. */
  readonly trigger?: 'chip' | 'none'
  readonly open?: boolean
  readonly onOpenChange?: (open: boolean) => void
  readonly disabled?: boolean
  /** Window the rows; default `auto`, from 60 rows up. */
  readonly virtualise?: boolean | 'auto'
  readonly labelOverrides?: Partial<KitSelectorLabels>
  readonly emptyMessage?: string
  /** `false` hides the built-in search box (the owner runs its own in `toolbar`); default `auto`, from 8 rows up. */
  readonly searchable?: boolean | 'auto'
  /** Groups fold with a chevron; with several groups, one of 8 rows or more starts folded unless it holds a tick or a search runs. */
  readonly collapsible?: boolean
  /** The owner's own search is running: every group opens. */
  readonly searching?: boolean
  /** Controls under the search row (filter chips, a count): the owner narrows `groups` itself. */
  readonly toolbar?: ReactNode
  /** A line under the list. */
  readonly footer?: ReactNode
  readonly testID?: string
}

export type KitSelectorProps =
  | (KitSelectorBase & { readonly kind: 'single'; readonly value: string | null; readonly onChange: (value: string) => void })
  | (KitSelectorBase & {
      readonly kind: 'multi'
      readonly value: readonly string[]
      readonly onChange: (value: readonly string[]) => void
      /** What no tick means: every value (a filter) or none (a pick list). */
      readonly emptyMeans: 'all' | 'none'
      /** A Select all button in the header and a Select all / Clear per titled group. */
      readonly selectAll?: boolean
    })

/**
 * The viewer's one selector: a bottom sheet on a phone, an anchored card on a regular window, with a search box from 8 rows up and a windowed list for hundreds of rows. Host API 14: absent on an older host, where the bundle keeps its own list (test `typeof Selector === 'function'`, never a version number).
 */
export declare const Selector: ((props: KitSelectorProps) => ReactElement | null) | undefined

/** Whether the hub has confirmed the signed-in user is an admin (`auth.me`). `false` while unanswered or on a hub that cannot say. */
export declare function useKitIsAdmin(): boolean

/** Host API 24: values for the `{{name}}` slots of a text; a `count` selects the key's plural form. */
export type KitTextVars = Readonly<Record<string, string | number>>
/** `(key, fallback, vars?) => string`: the viewer's catalog first, the plugin's own text when the key is unknown. `vars` (host API 24; ignored on an older host) fill `{{name}}` slots in either, the fallback too. */
export declare function useT(): (key: string, fallback: string, vars?: KitTextVars) => string

export interface KitMediaOrigin {
  /** The hub address media bytes should be fetched from; `null` until a hub is known. */
  readonly origin: string | null
  /** `true` once the viewer's election of the media origin answered. */
  readonly ready: boolean
  /** The elected origin failed to serve: fall back to the connected hub and re-elect on the next connection. */
  readonly reportFailure: () => void
}
export declare function useKitMediaOrigin(): KitMediaOrigin

/** Screen orientation, guarded: a no-op where the platform cannot lock it (web) or the native side is missing from the binary. */
export declare const kitOrientation: {
  readonly unlock: () => Promise<void>
  readonly lockPortrait: () => Promise<void>
}

export type KitLogFn = (scope: string, message: string, data?: unknown) => void
export declare const logger: Readonly<Record<'debug' | 'info' | 'warn' | 'error', KitLogFn>>

export declare const haptics: {
  readonly tap: () => void
  readonly action: () => void
  readonly detent: () => void
  readonly result: (success: boolean) => void
}

// --- navigation and shell ---------------------------------------------------------------------

/**
 * Answer the shell strip's Back while this component is mounted. Return `true` when the plugin went
 * back inside itself, `false` to let the strip leave the app. Optional: a plugin without it always leaves.
 */
export declare function useHostBack(handler: () => boolean): void

/** Call from a screen that must not reopen by itself after an app switch. */
export declare function useNonRestorableRoute(): void

/** A glyph name: a header glyph (`search`, `settings`, `filter`, `refresh`, `heart`, `star`, `plus`, `pencil`, `share`, `download`, `trash`, `info`, `check`, `close`, `more`) or an app glyph name. An unknown name draws nothing (the slot stays empty). */
export type KitIconName = string

/** An icon component (a lucide icon in the viewer). Prefer a `KitIconName`. */
export type KitIconComponent = ComponentType<{ size?: number | string; color?: string; strokeWidth?: number }>

export interface KitHeaderAction {
  readonly id: string
  readonly icon: KitIconName | KitIconComponent
  /** Spoken name of the action, never the state. */
  readonly label: string
  readonly onPress: () => void
  readonly badge?: boolean
  /** Host API 4: always behind the toolbar's `⋯`, whatever the room. */
  readonly overflow?: boolean
}

export interface KitHeaderSpec {
  readonly title?: string
  readonly subtitle?: string
  readonly actions?: readonly KitHeaderAction[]
}

/** @deprecated Use `ScreenToolbar`. Kept so a plugin published before the constant shell bar keeps working. */
export declare function useKitShellHeader(spec: (KitHeaderSpec & { readonly overlay?: boolean; readonly form?: 'root' | 'inner' }) | null): void
/** No shell bars / rail while `on` (a user's fullscreen, a player). */
export declare function useKitShellImmersive(on: boolean): void
/** The top inset the page must still spend. */
export declare function useKitShellTopInset(): number

export interface KitToolbarProps {
  readonly title?: string
  /** A quieter line under the title. */
  readonly subtitle?: string
  /** Back within the app; absent = no Back (a section root). */
  readonly onBack?: () => void
  /** Declared order, fitted to the width. An action with `overflow: true` (API 4) switches to the two-visible rule: `plus` last of them, the rest behind `⋯`. */
  readonly actions?: readonly KitHeaderAction[]
  /** Host API 6: the app's own logo (an `<Image>`, a `<SvgXml>`, an `<Icon>`), drawn between Back and the title. Keep it about 24-28 pt square. */
  readonly logo?: ReactNode
  /** Host API 9: the title becomes a button (announced as one). */
  readonly onTitlePress?: () => void
  /** Host API 9: a count drawn after the title (`99+` above 99). */
  readonly titleBadge?: number
  /**
   * Host API 31: at most this many actions in the bar (0 to 2, a larger number is 2), the rest behind `⋯`, whatever
   * the width. For a pushed screen with more actions than its bar should show. Absent = the rules of `actions`. Ignored on an older viewer.
   */
  readonly maxBarActions?: number
}
/** The section toolbar at the top of the plugin's content: Back, the section's title, its actions. */
export declare function ScreenToolbar(props: KitToolbarProps): ReactElement | null

export interface ScreenHeaderProps {
  readonly title?: string
  readonly subtitle?: string
  readonly actions?: readonly {
    readonly id: string
    readonly icon: KitIconComponent
    readonly label: string
    readonly onPress: () => void
    readonly active?: boolean
    readonly disabled?: boolean
    readonly testID?: string
    readonly badge?: boolean
    readonly caption?: string
    readonly priority?: number
  }[]
  readonly right?: ReactNode
  readonly onBack?: () => void
}
/** @deprecated Kept so a deployed bundle that imports it still gets a component; a plugin draws `ScreenToolbar`. */
export declare function ScreenHeader(props: ScreenHeaderProps): ReactElement | null

export interface KitAppSection {
  /** Unique within the app. `'settings'` is reserved for the host's own Settings entry: a section using it is dropped (and throws in development), so name yours differently. */
  readonly id: string
  /** Already translated. */
  readonly label: string
  /** Required: a section without an icon is refused in development. */
  readonly icon: KitIconName
  /** Unread / attention: a dot, or a count. */
  readonly badge?: boolean | number
  readonly render: () => ReactElement
}
export interface KitAppSettings {
  /** Addon settings drawn from the hub's schema (admin only). */
  readonly schema?: { readonly addonId: string; readonly cap: string; readonly sectionIds?: readonly string[]; readonly fieldKeys?: readonly string[] }
  /** App-specific rows above the schema form. */
  readonly render?: () => ReactElement
  /** Host API 39: the Settings page as tabs, drawn in a `SettingsFrame`. It replaces `render` and `schema`, which stay for an older host. */
  readonly tabs?: readonly SettingsFrameTab[]
}
/** One tab of a settings screen. It is mounted when first opened and stays mounted: its scroll position and its unsaved draft are kept. */
export interface SettingsFrameTab {
  readonly id: string
  /** Already translated. */
  readonly label: string
  readonly render: () => ReactElement
}
export interface SettingsFrameProps {
  /** Two or more draw the fixed tab header; one is drawn without a header. Give `tabs` or `children`, not both. */
  readonly tabs?: readonly SettingsFrameTab[]
  /** Controlled selection. Without it the frame keeps the selected tab itself, starting on the first. An id that is not offered shows the first. */
  readonly selected?: string
  readonly onSelect?: (id: string) => void
  /** The page without tabs (one opened from a row). */
  readonly children?: ReactNode
  readonly testID?: string
}
/**
 * Host API 39: the frame of a settings screen, under the app's own `ScreenToolbar`. It owns the scrolling: never put it
 * inside a `ScrollView` / `KitScreenScroll`, and never put one around a tab's content. The header and the Save / Discard
 * bar are fixed; the last row clears the bar, the keyboard and the app's bottom bar; the focused field is brought into
 * view. Absent on an older viewer: `typeof kit.SettingsFrame === 'function'`.
 */
export declare const SettingsFrame: ((props: SettingsFrameProps) => ReactElement) | undefined
export interface SettingsDraft {
  /** How many changes wait. 0 and no `invalid`: no bar. */
  readonly pending: number
  /** A field holds something that is not a value: Save rests. */
  readonly invalid?: boolean
  /** The save is in flight. */
  readonly saving?: boolean
  readonly onSave: () => void
  readonly onDiscard: () => void
}
/**
 * Host API 39: hands a form's unsaved state to the scroller around it (`SettingsFrame` or `KitScreenScroll`). True: it
 * draws the bar, so the form draws none. False: nothing does, the form draws its own `SaveDiscardBar`.
 * `SettingsSchemaForm` already does this. Several forms on one tab share one bar: Save and Discard act on every form of
 * the VISIBLE tab; another tab with a draft is marked with a dot. Absent on an older viewer.
 */
export declare const useSettingsDraft: ((draft: SettingsDraft) => boolean) | undefined
export interface AppSectionsProps {
  /** 1..6 (`KIT_MAX_APP_SECTIONS`), order = bar order. A host before API 26 takes four and one before 32 takes five: one more throws there in development and is dropped in production. */
  readonly sections: readonly KitAppSection[]
  /** The section shown first when none was restored. */
  readonly initial?: string
  readonly settings?: KitAppSettings
  readonly onChange?: (id: string) => void
  /** Where the active section is kept between mounts; default `app`. */
  readonly stateKey?: string
  /** Host API 9: stays mounted whichever section is active, above the sections and below the bar; touches pass through where it draws nothing. */
  readonly persistent?: ReactNode
}
/** Host API 4: the app's bottom bar (under 720 px) or side list, plus the Settings entry. */
export declare function AppSections(props: AppSectionsProps): ReactElement
/** For a pushed screen (an editor, a detail): hide the selector while mounted with `hidden` true. */
export declare function useAppSectionsHidden(hidden: boolean): void
/** Settings as a toolbar action where the bar has no room for its entry: one-section apps, and apps of six sections (of five on a host of API 26 to 31). `null` everywhere else: the bar has the entry, or there is nothing to open. Never draw a button of your own on `null` when you handed `settings` over. */
export declare function useAppSectionsSettingsAction(): KitHeaderAction | null

// --- tables ------------------------------------------------------------------------------------

export interface KitTableSort {
  readonly columnKey: string
  readonly dir: 'asc' | 'desc'
}
export interface KitTableFilterOption {
  readonly value: string
  /** How many of ALL the rows carry it. */
  readonly count: number
  readonly selected: boolean
}
export interface KitTableFilter {
  readonly id: string
  readonly label: string
  readonly options: readonly KitTableFilterOption[]
}
/** A sortable column, as the plugin's table definition names it. */
export interface KitTableSortColumn {
  readonly id: string
  readonly label: string
}
/** What `useDataTable(definition, rows)` returns, as far as `DataList` reads it. */
export interface KitTableController<Row> {
  readonly rows: readonly Row[]
  readonly totalCount: number
  readonly filteredCount: number
  readonly filters: readonly KitTableFilter[]
  readonly filtersActive: boolean
  readonly search: string
  readonly sort: KitTableSort | null
  readonly setSearch: (text: string) => void
  readonly toggleFilter: (filterId: string, value: string) => void
  readonly clearFilters: () => void
  readonly setSort: (sort: KitTableSort | null) => void
}

export type KitColumnRole = 'primary' | 'keep' | 'detail' | 'sheet' | 'hidden'
export interface KitColumn<Row> {
  readonly id: string
  readonly label: string
  /** The phone role: exactly one `primary`, at most two `keep`. */
  readonly mobile: KitColumnRole
  readonly width?: number | 'flex'
  readonly align?: 'start' | 'end'
  /** A header that cannot fit a word: a glyph with the label spoken. */
  readonly headerIcon?: string
  readonly value?: (row: Row) => unknown
  /** `detail`: what this row contributes to the second line; `null` = nothing for this row. */
  readonly text?: (row: Row) => string | null
  /** Columns mode: the cell. Absent = the column's text. */
  readonly cell?: (row: Row) => ReactElement
}
export interface KitGroupBy<Row> {
  readonly key: (row: Row) => string
  readonly label: (key: string) => string
}

export interface DataListProps<Row> {
  /** What `useDataTable(definition, rows)` returned. */
  readonly table: KitTableController<Row>
  /** The sortable columns of the definition, in the order the sort sheet lists them. */
  readonly sortColumns: readonly KitTableSortColumn[]
  /** `fold.detail` (host API 4) is the muted second line the `detail` columns make on a phone. */
  readonly renderRow: (row: Row, fold: { readonly detail: string }) => ReactElement
  readonly keyExtractor: (row: Row) => string
  /** Defaults to "Search". */
  readonly searchPlaceholder?: string
  /** Text of an enum option; absent = the raw value. */
  readonly optionLabel?: (filterId: string, value: string) => string | undefined
  /** Shown above the rows' empty state when the plugin has no rows at all. */
  readonly emptyText?: string
  readonly testID?: string
  /** Host API 4: `auto` (default) = rows under 720 px, real columns from 720 px. */
  readonly mode?: 'auto' | 'rows' | 'columns'
  readonly columns?: readonly KitColumn<Row>[]
  /** `loading` draws skeleton rows, `error` the retry state; default `ready`. */
  readonly state?: 'loading' | 'error' | 'ready'
  readonly error?: { readonly message: string; readonly onRetry?: () => void }
  /** The state of a source with no rows at all. */
  readonly empty?: { readonly icon: string; readonly title: string; readonly body?: string; readonly action?: { readonly label: string; readonly onPress: () => void } }
  readonly onEndReached?: () => void
  readonly loadingMore?: boolean
  readonly groupBy?: KitGroupBy<Row>
  /** With no sort picked, rows are ordered by this name, ties broken by the key. */
  readonly defaultOrder?: (row: Row) => string
  /** Columns mode: a row tap. */
  readonly onRowPress?: (row: Row) => void
}
export declare function DataList<Row>(props: DataListProps<Row>): ReactElement

export type DataListStatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'
export interface DataListThumbnail {
  /** An image address; a failed load falls back to the glyph, then the placeholder. */
  readonly uri?: string
  /** Request headers for `uri` (see `useAuthHeaders`). */
  readonly headers?: Record<string, string>
  /** Host API 6: `image/svg+xml` when the address has no `.svg` extension. An SVG (an addon logo) is drawn on iOS / Android too, with `headers`; raster and SVG are fitted whole, never cropped. */
  readonly mediaType?: string
  /** An icon-catalog key drawn when there is no image. */
  readonly glyph?: string
}
export interface DataListRowControl {
  readonly kind: 'switch'
  readonly value: boolean
  /** Spoken name of the switch. */
  readonly label: string
  readonly disabled?: boolean
  readonly onChange: (next: boolean) => void
}
export interface DataListRowBadge {
  readonly label: string
  readonly tone?: DataListStatusTone
  /** A `KitIconName`. */
  readonly icon?: string
  /** Drawn quieter. */
  readonly muted?: boolean
}
export interface DataListMenuItem {
  readonly id: string
  readonly label: string
  /** A `KitIconName`. */
  readonly icon?: string
  readonly destructive?: boolean
  readonly onPress: () => void
}
export interface DataListRowSelection {
  /** The box is drawn and a press anywhere on the row calls `onToggle`, never `onPress`. */
  readonly shown: boolean
  readonly checked: boolean
  /** Dimmed and inert; with `shown: false` the list is choosing and this row takes no part. */
  readonly disabled?: boolean
  readonly onToggle: () => void
}
export interface DataListRowProps {
  readonly title: string
  readonly subtitle?: string
  readonly thumbnail?: DataListThumbnail
  /** Trailing values, stacked: the first reads strongest. */
  readonly values?: readonly string[]
  /** Anything else after the values (a chip, a chevron). */
  readonly trailing?: ReactNode
  readonly status?: DataListStatusTone
  /** An icon-catalog key drawn in the status colour instead of a dot. */
  readonly statusGlyph?: string
  /** Spoken for the status, which has no text of its own. */
  readonly statusLabel?: string
  readonly onPress?: () => void
  readonly testID?: string
  /** Host API 4: lines the title may take; default 1. */
  readonly titleLines?: 1 | 2
  /** Host API 4: one instant control; its press never reaches `onPress`. */
  readonly control?: DataListRowControl
  /** Host API 4: small chips on the second line, at most three, then "+N". */
  readonly badges?: readonly DataListRowBadge[]
  /** Host API 4: the `⋯` menu; absent = no trigger. */
  readonly menu?: readonly DataListMenuItem[]
  /** Host API 4: drawn at reduced emphasis. */
  readonly dimmed?: boolean
  /** Host API 33: the row of a list that is choosing; an older host ignores it. */
  readonly selection?: DataListRowSelection
  /** Host API 33: one or two actions a swipe to the left reveals; a third is refused in development. Give the row the item's id as its `key`. */
  readonly swipeActions?: readonly DataListMenuItem[]
}
export declare function DataListRow(props: DataListRowProps): ReactElement

// --- device and settings ----------------------------------------------------------------------

export interface DeviceControlsProps {
  readonly deviceId: number
}
/** The device's state and controls: the accessory panel's own row for that device id. Added without a host API bump: guard `typeof DeviceControls`. */
export declare function DeviceControls(props: DeviceControlsProps): ReactElement

export interface DeviceEventsProps {
  readonly deviceId: number
  /** How many recent events to show (default 20, at most 100). */
  readonly limit?: number
}
/** The device's recent events, newest first. Guarded like `DeviceControls`. */
export declare function DeviceEvents(props: DeviceEventsProps): ReactElement

export type SettingsScope = 'cluster' | 'device-defaults' | 'node'
export interface SettingsSchemaFormProps {
  /** The addon whose settings these are. */
  readonly addonId: string
  /** The capability that declares the schema. */
  readonly cap: string
  /** Default `cluster`. */
  readonly scope?: SettingsScope
  /** Only for the `node` scope. */
  readonly nodeId?: string
  /** Show only these sections (by id); default all. */
  readonly sectionIds?: readonly string[]
  /** Show only these fields (by key); default all. With `sectionIds`, a field must pass both. Host API 38. */
  readonly fieldKeys?: readonly string[]
}
/** An addon's settings drawn from the schema the hub serves for them. Guard with `useKitIsAdmin`. */
export declare function SettingsSchemaForm(props: SettingsSchemaFormProps): ReactElement

// --- components --------------------------------------------------------------------------------

export interface IconProps {
  /** A key of the icon catalog (lucide names, e.g. `film`). An unknown name draws nothing. */
  readonly name: string
  readonly size?: number
  /** Defaults to the theme's foreground. */
  readonly color?: string
}
export declare function Icon(props: IconProps): ReactElement

export interface KitEmptyStateProps {
  readonly title: string
  readonly body?: string
  /** An app glyph name (`film`, `camera`, ...); absent = the tray. */
  readonly icon?: string
  readonly action?: {
    readonly label: string
    readonly onPress: () => void
    /** Host API 24. */
    readonly testID?: string
  }
  readonly tone?: 'neutral' | 'danger'
  /** Host API 24: centre in the parent's whole box (default), or sit inline. Ignored on an older host. */
  readonly fill?: boolean
  /** Host API 24. */
  readonly testID?: string
}
export declare function EmptyState(props: KitEmptyStateProps): ReactElement

export interface KitMenuRowProps {
  readonly label: string
  readonly onPress: () => void
  /** An app glyph name. */
  readonly icon?: string
  readonly destructive?: boolean
  readonly selected?: boolean
  readonly disabled?: boolean
  /** Drawn in place of `icon` (the caller sizes it). */
  readonly leading?: ReactNode
  /** After the label: a value, a check, a chevron. */
  readonly trailing?: ReactNode
  readonly testID?: string
}
export declare function MenuRow(props: KitMenuRowProps): ReactElement

export interface SkeletonBoxProps {
  readonly style?: StyleProp<ViewStyle>
}
export declare function SkeletonBox(props: SkeletonBoxProps): ReactElement

export interface ConfirmOptions {
  readonly title: string
  readonly message?: string
  /** Defaults to the host's Confirm. */
  readonly confirmLabel?: string
  /** Defaults to the host's Cancel. */
  readonly cancelLabel?: string
  /** The danger fill on the confirm button. */
  readonly destructive?: boolean
}
export declare function useConfirm(): (options: ConfirmOptions) => Promise<boolean>

export interface NoticeOptions {
  readonly title: string
  readonly message?: string
  /** Defaults to the host's OK. */
  readonly dismissLabel?: string
}
/** A one-button notice; nothing waits on its answer. */
export declare function useNotice(): (options: NoticeOptions) => void

export interface PickerSheetSearch {
  readonly value: string
  readonly onChange: (next: string) => void
  readonly placeholder: string
  /** Take focus when the row mounts. */
  readonly autoFocus?: boolean
}
export interface PickerSheetProps {
  readonly title: string
  readonly subtitle?: string
  /** Called by a backdrop tap (once the keyboard is down) and the back gesture. */
  readonly onClose: () => void
  /** The header's buttons: close, save, done. The caller decides. */
  readonly headerRight: ReactNode
  /** Before the title: a pushed page's Back. */
  readonly headerLeft?: ReactNode
  /** Absent while there is nothing to search. */
  readonly search?: PickerSheetSearch
  readonly children: ReactNode
  readonly testID?: string
}
export declare function PickerSheet(props: PickerSheetProps): ReactElement

export interface SheetHeaderProps {
  readonly title: string
  /** A glyph before the title. */
  readonly icon?: KitIconComponent
  /** Icon actions before the close button. */
  readonly actions?: ReactNode
  /** A line of chips beside the title. */
  readonly meta?: ReactNode
  /** Absent = no close button. */
  readonly onClose?: () => void
  /** Defaults to "Close". */
  readonly closeLabel?: string
  readonly testID?: string
}
export declare function SheetHeader(props: SheetHeaderProps): ReactElement

export interface SheetModalProps {
  readonly visible: boolean
  /** Back gesture, Esc on the web, and (unless overridden) a backdrop tap. */
  readonly onClose: () => void
  /** The card. */
  readonly children: ReactNode
  /** The card's own style: background, padding, radii, height cap. */
  readonly sheetStyle?: StyleProp<ViewStyle>
  /** Backdrop dim. */
  readonly scrimColor?: string
  /** A backdrop tap; defaults to `onClose`. */
  readonly onBackdropPress?: () => void
  /** Accessible name of the backdrop's close target. */
  readonly backdropLabel?: string
  readonly testID?: string
  /** Accessible name of the dialog (`aria-label` on the web, the dialog's name for a screen reader). */
  readonly dialogLabel?: string
  /** A centred card with a fade on every platform (a notice, not a sheet). */
  readonly centered?: boolean
  /** Draw the sheet in the tree instead of a native modal, and keep its children mounted after it closes. */
  readonly retain?: boolean
}
export declare function SheetModal(props: SheetModalProps): ReactElement

export interface GlassSurfaceProps {
  readonly children?: ReactNode
  /** Layout only: size, position, margins. */
  readonly style?: StyleProp<ViewStyle>
  /** Corner radius; defaults to the full pill. */
  readonly radius?: number
  /** A palette colour that washes the glass (an active state). */
  readonly tint?: string
  /** Fill the parent's box as a background layer behind sibling content. */
  readonly fill?: boolean
  /** Press feedback on iOS glass. */
  readonly interactive?: boolean
  /** `bar` = the darker, more opaque wash of the tab bar. */
  readonly variant?: 'floating' | 'bar'
  /** Padding inside the surface. */
  readonly contentStyle?: StyleProp<ViewStyle>
  /** The soft drop shadow under blur / solid glass. */
  readonly shadow?: boolean
  readonly testID?: string
  readonly pointerEvents?: 'auto' | 'none' | 'box-none' | 'box-only'
  readonly onLayout?: (event: LayoutChangeEvent) => void
}
export declare function GlassSurface(props: GlassSurfaceProps): ReactElement

export interface SectionProps {
  /** Optional section title above the card. */
  readonly title?: string
  /** The title folds the card away. Needs a `title`. */
  readonly collapsible?: boolean
  /** Start folded (only with `collapsible`). */
  readonly defaultCollapsed?: boolean
  /** A short value beside a collapsible title, visible while folded. */
  readonly titleValue?: string
  readonly testID?: string
  /** Draw no card: the children fill the section as they are. */
  readonly bare?: boolean
  readonly children: ReactNode
}
export declare function Section(props: SectionProps): ReactElement

/** One line of a `ReorderList`. */
export interface ReorderRow {
  readonly id: string
  readonly label: string
  /** Muted, at the end of the row. */
  readonly value?: string
  /** The row opens something: it is pressable and wears a chevron. */
  readonly onPress?: () => void
}
export interface ReorderListProps {
  readonly rows: readonly ReorderRow[]
  /** Every id, in the new order. Only when the order changed. */
  readonly onReorder: (ids: string[]) => void
  readonly testID?: string
}
/** Rows a person puts in order, by the handle, a screen reader's "Move up" / "Move down" or the arrow keys. Controlled: it draws the `rows` it is given. Goes inside a `Section`. Host API 38: `typeof kit.ReorderList === 'function'`. */
export declare function ReorderList(props: ReorderListProps): ReactElement | null

export interface ToggleRowProps {
  readonly label: string
  readonly description?: string
  /** A leading icon component. */
  readonly icon?: KitIconComponent
  readonly value: boolean
  readonly onValueChange: (value: boolean) => void
  /** Hide the bottom hairline (the last row in a card). */
  readonly last?: boolean
  readonly disabled?: boolean
  /** `tap` (default) suits a display preference; `action` a switch that changes what the system does. */
  readonly haptic?: 'tap' | 'action'
  readonly descriptionTestID?: string
  readonly switchTestID?: string
  readonly switchAccessibilityLabel?: string
  /** Extra lines under the label and description. */
  readonly detail?: ReactNode
  /** Leading control beside the switch (a spinner while its write is in flight). */
  readonly accessory?: ReactNode
  /** Overrides the row's opacity; wins over `disabled`. */
  readonly opacity?: number
  /** Menu type scale, for a toggle inside an anchored menu. */
  readonly compact?: boolean
}
export declare function ToggleRow(props: ToggleRowProps): ReactElement

export interface SelectOption<T extends string | number> {
  readonly value: T
  readonly label: string
  readonly detail?: string
}
export interface SelectRowProps<T extends string | number> {
  readonly label: string
  /** A leading icon component. */
  readonly icon?: KitIconComponent
  readonly options: readonly SelectOption<T>[]
  readonly value: T
  readonly onChange: (value: T) => void
  /** Hide the bottom hairline (the last row in a card). */
  readonly last?: boolean
}
export declare function SelectRow<T extends string | number>(props: SelectRowProps<T>): ReactElement

// --- admin building blocks (host API 5; additions of host API 6 marked) -----------------------

/** The one status vocabulary. `unknown` is not `offline`: no answer yet, drawn dashed and neutral. */
export declare const STATUS_KINDS: readonly ['online', 'degraded', 'failed', 'updating', 'offline', 'unknown']
export type StatusKind = (typeof STATUS_KINDS)[number]
/** A server word to the vocabulary; anything unrecognised (and `null` / `undefined`) is `unknown`, never `offline`. */
export declare function toStatusKind(raw: string | null | undefined): StatusKind

export interface StatusPillProps {
  readonly status: StatusKind
  /** Replaces the vocabulary's own word (`Online` to `3 nodes up`). */
  readonly label?: string
  readonly size?: 'sm' | 'md'
  /** Host API 6: a catalog glyph in place of the vocabulary's own (`server`, `shield`, ...). The word still carries the meaning. */
  readonly icon?: string
}
export declare function StatusPill(props: StatusPillProps): ReactElement

/** A stat value: a missing one (`null`, `undefined`, not finite) is drawn as a dash, never `0`. */
export type StatValue = number | string | null | undefined
export interface StatTrend {
  /** The change since the previous reading. `null` = not known: no trend is drawn. */
  readonly delta: number | null
  /** Which way is good news. Default: neither (neutral). */
  readonly goodWhen?: 'up' | 'down'
  /** Text after the arrow (`+3 %`). Default: the signed delta. */
  readonly label?: string
}
export interface StatTileProps {
  readonly label: string
  readonly value: StatValue
  readonly unit?: string
  readonly format?: {
    /** Fraction digits of a number; trailing zeros are kept. Default: as the number is. */
    readonly decimals?: number
  }
  readonly trend?: StatTrend
  /** Host API 6: a glyph before the label, any key of the icon catalog. */
  readonly icon?: string
  /** Hosts a `Sparkline` under the number. */
  readonly children?: ReactNode
  readonly testID?: string
}
export declare function StatTile(props: StatTileProps): ReactElement

export interface KeyValueItem {
  readonly key: string
  readonly label: string
  readonly value: StatValue
  readonly unit?: string
  /** Monospace: an id, a hash, an address. */
  readonly mono?: boolean
  /** Host API 6: a glyph before the label, any key of the icon catalog. */
  readonly icon?: string
}
export interface KeyValueCardProps {
  readonly title?: string
  readonly items: readonly KeyValueItem[]
  readonly testID?: string
}
export declare function KeyValueCard(props: KeyValueCardProps): ReactElement

/** `heat` is host API 37: an older host draws no colour for it. */
export type SparklineTone = 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'heat' | 'muted'
export interface SparklineProps {
  /** `null` / `undefined` is a gap, never `0`. */
  readonly samples: readonly (number | null | undefined)[]
  /** Accessible label. */
  readonly label: string
  readonly width?: number
  readonly height?: number
  readonly tone?: SparklineTone
  /** Host API 37: as wide as the box it is in, a column or a row, from edge to edge (`width` is ignored; beside something else in a row, the room that is left), `height` tall, with the area under the line filled. A gap stays a gap, in the area too. An older host ignores it and draws the small line. */
  readonly fill?: boolean
}
export declare function Sparkline(props: SparklineProps): ReactElement

export interface TabOption<T extends string = string> {
  readonly id: T
  readonly label: string
  /** A small number after the label; `null` / absent draws none, never a `0` for "unknown". */
  readonly count?: number | null
  readonly disabled?: boolean
  /** Host API 6: a glyph before the label, any key of the icon catalog. */
  readonly icon?: string
  /** Host API 39: a dot after the label, for a tab holding something unsaved. */
  readonly dot?: boolean
}
export interface SegmentedTabsProps<T extends string> {
  readonly options: readonly TabOption<T>[]
  readonly value: T
  readonly onChange: (id: T) => void
  /** Force scrolling on or off; default decided by the number and length of the labels. */
  readonly scrollable?: boolean
  /** Host API 9: every tab gets a × that calls this with its id (the strip then always scrolls). The active tab stays until the app changes `value`. */
  readonly onClose?: (id: T) => void
  /** Host API 9: a "+" after the strip, pinned at the right, outside the scroll. */
  readonly onAdd?: () => void
  readonly testID?: string
}
export declare function SegmentedTabs<T extends string>(props: SegmentedTabsProps<T>): ReactElement

export interface SearchFieldProps {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly placeholder?: string
  readonly autoFocus?: boolean
  readonly testID?: string
  /** Host API 31: Enter, or the keyboard's search key. The field keeps the focus. Ignored on an older viewer. */
  readonly onSubmit?: () => void
}
export declare function SearchField(props: SearchFieldProps): ReactElement

export type ChipSelectMode = 'single' | 'multi'
export interface FilterChipOption {
  readonly id: string
  readonly label: string
  /** Host API 33: drawn before the label (a small face); 18 pt or less keeps the chip's height. */
  readonly leading?: ReactNode
  readonly disabled?: boolean
}
export interface FilterChipsProps {
  readonly options: readonly FilterChipOption[]
  readonly selected: readonly string[]
  readonly onChange: (selected: readonly string[]) => void
  /** Default `multi`. `single` replaces and a second press clears. */
  readonly mode?: ChipSelectMode
  readonly testID?: string
}
export declare function FilterChips(props: FilterChipsProps): ReactElement
/** Case- and accent-insensitive "does this text contain the query"; an empty query matches everything. */
export declare function matchesQuery(text: string, query: string): boolean
/** The selection rule of `FilterChips`. */
export declare function toggleChip(selected: readonly string[], id: string, mode: ChipSelectMode): readonly string[]

export declare const LOG_LEVELS: readonly ['error', 'warn', 'info', 'debug']
export type LogLevel = (typeof LOG_LEVELS)[number]
export interface LogViewLine {
  readonly id: string
  /** ISO timestamp (or any text; only `HH:MM:SS` of an ISO one is shortened). */
  readonly time: string
  readonly level: LogLevel
  readonly message: string
  readonly scope?: string
}
export interface LogViewProps {
  /** Oldest first; the tail is the end. */
  readonly lines: readonly LogViewLine[]
  /** Controlled threshold; omit for the view to keep its own (default `info`). */
  readonly level?: LogLevel
  readonly onLevelChange?: (level: LogLevel) => void
  readonly query?: string
  /** Follow the tail on mount. Default on. */
  readonly initialFollow?: boolean
  /** Shown when no line passes the filters. */
  readonly empty?: ReactNode
  readonly testID?: string
  /** Host API 31. Default: lines with a level and a time. */
  readonly mode?: 'levels'
}
/** Host API 31: one line of a plain text. Build them with `plainLogLines`, `appendLogText` and `prependLogText`, never by hand. */
export interface PlainLogLine {
  /** Grows from the first line to the last; never reused. */
  readonly id: number
  readonly text: string
}
/** Host API 31: a line above the text that says something about the file. */
export interface LogViewNote {
  readonly icon: 'info' | 'lock'
  readonly text: string
}
/** Host API 31: `LogView` for a text file or a raw log. An older host cannot draw it: test `plainLogLines` first. */
export interface LogViewPlainProps {
  readonly mode: 'plain'
  readonly lines: readonly PlainLogLine[]
  /** Offer the follow of the end. Off for a file that does not grow. Default on. */
  readonly followable?: boolean
  /** Follow the end on mount. Default on. */
  readonly initialFollow?: boolean
  /** Open at the end of the text instead of its start, without following it. Default: only when it follows on mount. */
  readonly openAtEnd?: boolean
  /** Read the file again only while this says so. Also called when a search or a scroll up stops the follow. */
  readonly onFollowChange?: (following: boolean) => void
  /** Which part of the file is loaded ("Last 1 MB of 48 MB"), in the caller's words. */
  readonly partLabel?: string
  /** There are lines before the first one. They are asked for by the link, and when the person scrolls to the top. */
  readonly hasEarlier?: boolean
  readonly loadingEarlier?: boolean
  readonly onLoadEarlier?: () => void
  readonly note?: LogViewNote
  /** Shown when there is no text. */
  readonly empty?: ReactNode
  /** The search field is `<testID>-search`. */
  readonly testID?: string
}
export declare function LogView(props: LogViewProps | LogViewPlainProps): ReactElement
/** Host API 31: a whole text, or the piece of it that was read first. Absent on an older viewer: guard with `typeof plainLogLines === 'function'`. */
export declare const plainLogLines: ((text: string) => readonly PlainLogLine[]) | undefined
/** Host API 31: the text that follows what `lines` holds (what a growing file gained). Absent on an older viewer. */
export declare const appendLogText: ((lines: readonly PlainLogLine[], text: string) => readonly PlainLogLine[]) | undefined
/** Host API 31: the text that comes before what `lines` holds (the earlier part of a long file). Absent on an older viewer. */
export declare const prependLogText: ((lines: readonly PlainLogLine[], text: string) => readonly PlainLogLine[]) | undefined
/** Lines at `minLevel` or worse that contain `query`. */
export declare function filterLogLines(lines: readonly LogViewLine[], minLevel: LogLevel, query?: string): readonly LogViewLine[]

export interface JobError {
  /** The error by name (`EACCES`, `HubUnreachable`). */
  readonly name: string
  readonly message?: string
}
export type JobProgressValue = { readonly kind: 'known'; readonly fraction: number } | { readonly kind: 'unknown' }
export type JobState =
  | { readonly kind: 'queued' }
  | { readonly kind: 'running'; readonly progress: JobProgressValue }
  | { readonly kind: 'succeeded' }
  | { readonly kind: 'failed'; readonly error: JobError }
export type JobEvent =
  | { readonly type: 'start' }
  | { readonly type: 'progress'; readonly fraction: number | null }
  | { readonly type: 'succeed' }
  | { readonly type: 'fail'; readonly error: JobError }
  | { readonly type: 'retry' }
export interface JobProgressProps {
  /** What the job does. */
  readonly title: string
  readonly state: JobState
  /** Offered on a failed job. */
  readonly onRetry?: () => void
  readonly testID?: string
}
export declare function JobProgress(props: JobProgressProps): ReactElement
/** The initial state of a job (exported by the host as `JOB_QUEUED`). */
export declare const JOB_QUEUED: JobState
/** A job moves forward only (queued, running, succeeded | failed); `retry` is the one way back. */
export declare function advanceJob(state: JobState, event: JobEvent): JobState

/** A secret in a form is a CHANGE, never a value: the hub says only whether one is set. */
export type SecretChange =
  | { readonly kind: 'keep' }
  | { readonly kind: 'set'; readonly value: string }
  | { readonly kind: 'clear' }
export declare const KEEP_SECRET: SecretChange
/** The wire value of a change: `undefined` leaves the secret alone, a string replaces it, `null` removes it. */
export declare function secretPayload(change: SecretChange): string | null | undefined
export interface SecretFieldProps {
  readonly label: string
  /** Whether the hub holds a value. The value itself is never given to the app. */
  readonly isSet: boolean
  readonly change: SecretChange
  readonly onChange: (change: SecretChange) => void
  readonly error?: string
  readonly disabled?: boolean
  readonly testID?: string
  /**
   * Host API 39: the stored value's view, exactly as the hub served it in the settings (`{ $secret, set }`), never a
   * reference built by the app. With it an administrator gets the eye on the stored value: the kit asks the hub on the
   * press (audited), keeps the answer to itself and forgets it when the page, the sheet or the app is left. Only a
   * secret of the app's OWN addon is asked for; anything else draws no eye. While the stored value is shown the box
   * cannot be edited, so it never reaches `onChange`. Pass it only together with `isSet`. An older host ignores it.
   */
  readonly stored?: unknown
}
export declare function SecretField(props: SecretFieldProps): ReactElement

/**
 * `text` | `multiline` | `number` | `secret` are API 5. Host API 6 adds `boolean` (a switch whose value in
 * `values` is the string `'true'` or `'false'`, absent = off), `select` (one of `options`, stores its `value`)
 * and `note` (read-only `text`, holds no value, never an error).
 */
export type FormFieldKind = 'text' | 'multiline' | 'number' | 'secret' | 'boolean' | 'select' | 'note'
/** Host API 6: one choice of a `select` field. */
export interface FormFieldOption {
  readonly value: string
  readonly label: string
}
export interface FormFieldSpec {
  readonly id: string
  readonly label: string
  readonly kind?: FormFieldKind
  readonly required?: boolean
  /** For `select`: names "nothing chosen yet". */
  readonly placeholder?: string
  readonly help?: string
  /** Host API 6, `select` only: the choices. */
  readonly options?: readonly FormFieldOption[]
  /** Host API 6, `note` only: the text drawn (`label` is not shown for a note). */
  readonly text?: string
  /** `secret` only: whether the hub already holds a value (the value itself is never known here). */
  readonly isSet?: boolean
  /** A message when the value is not acceptable, `null` when it is. Not run on an empty optional field. */
  readonly validate?: (value: string) => string | null
}
export interface FormSheetProps {
  readonly visible: boolean
  readonly title: string
  /** Host API 6: read-only explanatory text above the fields. */
  readonly note?: string
  readonly fields: readonly FormFieldSpec[]
  readonly values: Readonly<Record<string, string>>
  readonly secrets?: Readonly<Record<string, SecretChange>>
  readonly onChange: (id: string, value: string) => void
  readonly onSecretChange?: (id: string, change: SecretChange) => void
  /** Hub-side errors by field id (shown over the client-side ones). */
  readonly serverErrors?: Readonly<Record<string, string>>
  readonly submitLabel?: string
  readonly busy?: boolean
  readonly onSubmit: () => void
  readonly onCancel: () => void
  readonly testID?: string
}
export declare function FormSheet(props: FormSheetProps): ReactElement

export interface CodeBlockProps {
  /** Text as is, or any value to show as JSON. */
  readonly code: unknown
  readonly copyable?: boolean
  readonly maxHeight?: number
  readonly testID?: string
}
export declare function CodeBlock(props: CodeBlockProps): ReactElement

// --- host API 7: the timeline core and the media hand-over (planning#1198) ---------------------

/** Where a card's picture comes from; every field is optional. */
export interface TimelineItemThumbnail {
  readonly url?: string
  readonly mintUrl?: string
  readonly fallbackId?: string
}
/** One entry of a `Timeline`. */
export interface TimelineItem {
  readonly id: string
  /** The instant the entry is placed at on the time axis (epoch ms). */
  readonly atMs: number
  /** End of the span the entry covers, when it has one. */
  readonly endMs?: number
  /** Kind key; drives the card's accent colour and the caption fallback. */
  readonly kind: string
  readonly deviceId: number
  /** The entry's own caption; null falls back to the kind. */
  readonly caption: string | null
  readonly thumbnail: TimelineItemThumbnail | null
  /** The entries a merged card stands for; empty for a single entry. */
  readonly members: readonly TimelineItem[]
}
/** The stretch of time the axis spans: `toMs` is the top edge (newest), `fromMs` the bottom. */
export interface TimelineWindow {
  readonly fromMs: number
  readonly toMs: number
}
export interface TimelineThumbArgs {
  readonly item: TimelineItem
  readonly width: number
  readonly height: number
}
/** The consumer's Filters panel: a chip above the axis opens it over the timeline. */
export interface TimelineFilters {
  /** The chip's own words, already translated by the app. */
  readonly label: string
  /** Draw the chip active (a filter is applied). */
  readonly active: boolean
  readonly render: (close: () => void) => ReactNode
}
export interface TimelineProps {
  readonly items: readonly TimelineItem[]
  readonly window: TimelineWindow
  /** `true` folds near neighbours into one card; `false` (default) keeps one card per item, pushed below the one above when they would overlap. */
  readonly merge?: boolean
  readonly renderThumb?: (args: TimelineThumbArgs) => ReactElement
  readonly captionFor?: (item: TimelineItem) => string
  /** A card was pressed; the item is the one pressed (the anchor of a merged card). */
  readonly onItemPress?: (item: TimelineItem) => void
  readonly filters?: TimelineFilters
  /** Zoom level, an index into the camera timeline's table (0 widest, 5 tightest); default 4. */
  readonly zoomIndex?: number
  /** Drawn over the empty axis: loading, nothing found, failed. An empty axis alone means nothing was found. */
  readonly overlay?: ReactNode
  /** `true` draws the axis flat (no card offset by overlap). Absent on a viewer that predates it: the prop is ignored there. */
  readonly flat?: boolean
  /** Host API 16: a card is a horizontally scrollable row, one thumbnail per entry. Default: `merge || onLongPressEntry !== undefined`. `false` keeps the single 16:9 picture. Ignored on an older viewer. */
  readonly thumbRow?: boolean
  /** Host API 16: the camera timeline's range `-` / `+` controls; `zoomIndex` is the start. Ignored on an older viewer. */
  readonly zoomControls?: boolean
  /** Host API 16: a hold on one thumbnail. Offer `useKitShareMedia` or `useMediaDownload` here. Ignored on an older viewer. */
  readonly onLongPressEntry?: (item: TimelineItem) => void
}
/** Newest at the top, scrolling down goes back in time. Fills the height its parent gives it. */
export declare function Timeline(props: TimelineProps): ReactElement

export interface MediaDownloadRequest {
  /** Absolute URL on the hub's data plane. */
  readonly url: string
  /** Cache file name, extension included. */
  readonly fileName: string
  /** Mime for the share sheet. */
  readonly mime: string
  readonly headers?: Record<string, string>
}
/** Delivers one file (the share sheet on a phone, a new tab on the web). `false` means the operator got nothing. */
export type MediaDownloader = (request: MediaDownloadRequest) => Promise<boolean>
export declare function useMediaDownload(): MediaDownloader

export type ViewerMedia =
  | { readonly kind: 'video'; readonly url: string; readonly headers?: Record<string, string> }
  | { readonly kind: 'image'; readonly url: string; readonly headers?: Record<string, string> }
  /** No bytes to show, and the reason in the app's words. */
  | { readonly kind: 'unavailable'; readonly message: string; readonly severity: 'muted' | 'danger' }
export interface ViewerMetaRow {
  readonly key: string
  readonly label: string
  readonly value: string
}
/** Host API 31: where the decoded picture may be kept: in memory only, or also as a file on the device. */
export type MediaImageCache = 'memory' | 'memory-disk'
export interface MediaViewerProps {
  readonly visible: boolean
  readonly title: string
  readonly media: ViewerMedia
  readonly metaRows: readonly ViewerMetaRow[]
  /** Buttons in the top bar, before Close (download, delete, ...). */
  readonly actions?: ReactNode
  /** Anything between the stage and the metadata. */
  readonly beforeMeta?: ReactNode
  readonly footerHint?: string
  /** Tints the stage background. */
  readonly accent: string
  /** Named in the log line when playback fails. */
  readonly mediaId: string
  readonly onMediaError: () => void
  readonly closeLabel: string
  readonly onClose: () => void
  /**
   * Host API 31. `memory` keeps an image in memory only, so nothing of it is written on the device: for a file that is
   * not the hub's own media. Default `memory-disk`.
   */
  readonly imageCache?: MediaImageCache
  /** Host API 31: cap the stage so that the details stay in the window (a 16:9 stage fills a desktop). */
  readonly fitStage?: boolean
  /** Host API 31: an image zooms (pinch, double tap, wheel). Nothing for a video or a sound. */
  readonly zoomImage?: boolean
}
export declare function MediaViewer(props: MediaViewerProps): ReactElement

// --- host API 9: device storage, frame keep-alive, wide layouts ---------------------------------

export interface KitStorage {
  /** `false` until the hub and the signed-in person are both known; every call rejects until then. */
  readonly ready: boolean
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  removeItem(key: string): Promise<void>
}
/** Host API 9: a small key-value store on this device, keyed by the active hub AND the signed-in user. Values are strings. */
export declare function useKitStorage(namespace: string): KitStorage
/** Host API 9: the window width from which a kit table shows real columns; use it for your own wide layouts. */
export declare const KIT_WIDE_BREAKPOINT: number
/** Host API 9: ask the shell to keep this app's frame mounted (hidden) when the user switches app. Call from the app's root. */
export declare function useKitKeepFrame(enabled?: boolean): void
/** Host API 9: true while this frame is the app on screen AND the application is in the foreground. */
export declare function useKitFrameActive(): boolean

// --- host API 10: this phone's push, and opening an app at a place -------------------------------
// A bundle detects each export by presence (`typeof kit.useKitPushStatus === 'function'`), never by the
// version number, so it still loads on a host older than API 10 and simply hides what needs them.

export type KitPushState =
  /** The host has not read the state yet: not an answer (neither "not asked" nor "denied"). */
  | 'unknown'
  /** The platform cannot receive push (for instance a web build without support). */
  | 'unsupported'
  /** The OS permission was never requested. */
  | 'not-asked'
  /** The OS permission was refused. */
  | 'denied'
  /** Permission granted, registration with the hub in progress. */
  | 'registering'
  /** This phone is registered on this hub and can receive notifications. */
  | 'registered'
  /** Registration failed. */
  | 'error'
export interface KitPushStatus {
  readonly state: KitPushState
  /** A localized, human-readable reason from the viewer's registration runtime. */
  readonly detail: string | null
  /** This phone's registered name on the hub, when known. */
  readonly deviceName: string | null
  /** Opens the viewer's own permission flow; a no-op when not applicable. */
  readonly requestPermission: () => void
}
/** Host API 10: the push status of THIS phone, from the viewer's registration runtime. */
export declare function useKitPushStatus(): KitPushStatus

/** What a test push may carry, as the viewer's test panel offers it. */
export type KitTestPushMedia = 'image' | 'gif' | 'video' | 'live'
/** Host API 10: every media kind a test push may carry. */
export declare const KIT_TEST_PUSH_MEDIA: readonly KitTestPushMedia[]
export interface KitTestPushInput {
  readonly media: readonly KitTestPushMedia[]
  /** The camera the media is rendered from; required when `media` is not empty. */
  readonly cameraId: number | null
  /** The notification group to simulate (host API 17, named `groupId` from host API 20): the phone shows the group's identity. Absent: the plain test. A host older than 20 ignores it. */
  readonly groupId?: string
  /** The saved server to test against (host API 18; `useKitTestTargets` lists them). Absent, or the active server: the active hub. A server that is not saved, or has no registration of this phone, is `{ ok: false }` with the host's translated `error`, and no call is made. */
  readonly serverId?: string
}
export type KitTestPushResult =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly error: string
      /** Set when the cause is one the app can act on: the group does not exist for this person (host API 17). */
      readonly reason?: 'group-not-found'
    }
export interface KitSendTestPush {
  /** `false` when this phone is not registered. */
  readonly available: boolean
  /** The host fills in this phone's device and installation ids; the app never sees them. */
  readonly send: (input: KitTestPushInput) => Promise<KitTestPushResult>
}
/** Host API 10: send a test notification to THIS phone through the hub. */
export declare function useKitSendTestPush(): KitSendTestPush

export type KitTestCallEndKind = 'withdrawn' | 'answered-elsewhere'
export interface KitTestCallInput {
  /** The camera that rings. Absent: the first doorbell the person can see, else the first camera. */
  readonly cameraId?: number
  /** Seconds before the ring leaves. Absent: now. */
  readonly delaySeconds?: 0 | 5 | 10 | 30
  /** How long the ring lasts, 5 to 120. Absent: the doorbell's own ring time. */
  readonly ringSeconds?: number
  /** End the ring early; `afterSeconds` must be shorter than the ring. Absent: it runs out unanswered. */
  readonly end?: { readonly kind: KitTestCallEndKind; readonly afterSeconds: number }
  /** The saved server to ring from (host API 18; `useKitTestTargets` lists them). Absent, or the active server: the active hub. Not saved or not registered: `{ status: 'failed' }`, no call is made. */
  readonly serverId?: string
}
export type KitTestCallRefusal =
  | 'not-own-device'
  | 'installation-mismatch'
  | 'rate-limited'
  | 'no-call-token'
  | 'camera-not-visible'
  | 'no-camera'
  | 'camera-busy'
  | 'not-ringable'
  | 'not-sent'
export type KitTestCallResult =
  | { readonly status: 'sent'; readonly callId: string; readonly cameraId: number; readonly ringSeconds: number; readonly end?: KitTestCallInput['end'] }
  | { readonly status: 'scheduled'; readonly callId: string; readonly cameraId: number; readonly ringSeconds: number; readonly startsAtMs: number; readonly end?: KitTestCallInput['end'] }
  | { readonly status: 'refused'; readonly reason: KitTestCallRefusal; readonly retryAfter?: number; readonly detail?: string; readonly error: string }
  | { readonly status: 'failed'; readonly error: string }
export interface KitSendTestCall {
  readonly send: (input: KitTestCallInput) => Promise<KitTestCallResult>
}
/** Host API 17: ring THIS phone as a doorbell call (the host fills in the phone's ids). Absent on an older viewer: guard with `typeof useKitSendTestCall === 'function'`. */
export declare const useKitSendTestCall: (() => KitSendTestCall) | undefined

export interface KitTestTarget {
  /** Pass this as `serverId` to `useKitSendTestPush().send` / `useKitSendTestCall().send`. */
  readonly serverId: string
  /** The hub's own name when it set one, else the label this phone saved it under. */
  readonly name: string
  /** Whether it is the server the app is connected to now. */
  readonly active: boolean
}
/** Host API 18: the saved servers this phone is push-registered on, the targets of a test push or call. Absent on an older viewer: guard with `typeof useKitTestTargets === 'function'`. */
export declare const useKitTestTargets: (() => readonly KitTestTarget[]) | undefined

/** Host API 10: the query the app was opened with (`{ section: 'history' }`); stable for one launch, new when a new launch carries other params. */
export declare function useKitLaunchParams(): Readonly<Record<string, string>>

// Additive text and hand-over exports (host API 10, no new module id). Each is detected by presence
// (`typeof kit.useKitClipboard === 'function'`); a viewer without it keeps the bundle's own fallback.
export interface KitRichTextProps {
  readonly text: string
  readonly size?: number
  readonly muted?: boolean
  readonly numberOfLines?: number
  readonly selectable?: boolean
  readonly onLinkPress?: (href: string) => void
  readonly testID?: string
}
/** A message body with its markup rendered (bold, links, lists). A component: a function or a memo object. Absent on an older viewer. */
export declare const KitRichText: ((props: KitRichTextProps) => ReactElement) | undefined
/** The system clipboard, native included. Absent on an older viewer: guard with `typeof useKitClipboard === 'function'`. */
export declare const useKitClipboard: (() => { copy(text: string): Promise<boolean> }) | undefined
export interface KitShareFileInput {
  readonly name: string
  readonly mimeType: string
  readonly text: string
}
/** Hands a text file to the person (share sheet on native, a download on the web). Absent on an older viewer. */
export declare const useKitShareFile:
  | (() => { share(file: KitShareFileInput): Promise<'shared' | 'downloaded' | 'failed'> })
  | undefined

/** Host API 16: `shared` the share sheet took it; `downloaded` the browser saved it; `failed` the person got nothing. */
export type KitShareFileResult = 'shared' | 'downloaded' | 'failed'
export interface KitShareMediaRequest {
  /** An absolute URL, or a path on the connected hub (`/api/...`). */
  readonly url: string
  /** The name offered to the destination; default is the URL's file name. */
  readonly fileName?: string
  /** Default is implied by the extension, else `image/jpeg`. */
  readonly mimeType?: string
}
/**
 * Host API 31. `shared`: the panel opened and closed (a phone does not say whether anything was sent). `cancelled`: the
 * caller's signal, or, in a browser, the person closed the panel. `unavailable`: this device or browser cannot share this
 * file. `needs-tap`: the browser opens its panel only right after a tap, and the copy took longer; the same request
 * again, from a tap within two minutes, shares the bytes that already came. `failed`: the rest.
 */
export type KitShareTemporaryResult = 'shared' | 'cancelled' | 'unavailable' | 'needs-tap' | 'failed'
export interface KitShareProgress {
  readonly receivedBytes: number
  /** `null` when the hub did not say how large the file is. */
  readonly totalBytes: number | null
}
export interface KitShareTemporaryOptions {
  readonly onProgress?: (progress: KitShareProgress) => void
  /** Aborting it stops the copy; once the panel is open it changes nothing. */
  readonly signal?: AbortSignal
}
/** The file `canShare` is asked about; a browser refuses some types. */
export interface KitShareCandidate {
  readonly fileName?: string
  readonly mimeType?: string
}
export interface KitShareMedia {
  /** Never throws: any failure is `failed`. The hub credential is attached only when the URL is on the hub's own origin. */
  readonly share: (request: KitShareMediaRequest) => Promise<KitShareFileResult>
  /**
   * Host API 31: the same panel, with the copy deleted when it closes (on Android about a minute after the answer), and
   * progress and a cancel while the copy arrives. Never throws, and never downloads in a browser: `unavailable` there.
   * A type nobody named and the file name does not imply is plain bytes. Absent on an older viewer.
   */
  readonly shareTemporary?: (request: KitShareMediaRequest, options?: KitShareTemporaryOptions) => Promise<KitShareTemporaryResult>
  /** Host API 31: whether this device or browser has a share panel for such a file. Hide the action when it is false. Absent on an older viewer. */
  readonly canShare?: (file?: KitShareCandidate) => boolean
}
/** Host API 16: an image or other media, by URL, through the system share sheet. Absent on an older viewer: guard with `typeof useKitShareMedia === 'function'`. */
export declare const useKitShareMedia: (() => KitShareMedia) | undefined

// --- host API 11: a file the person picks, uploaded to a hub URL ---------------------------------

export type KitPickKind = 'documents' | 'media' | 'any'
export interface KitPickOptions {
  /** `documents`: PDFs, text, office files, archives. `media`: images, video, audio. `any`: everything. Default `any`. */
  readonly kinds?: KitPickKind
  /** Default false. */
  readonly multiple?: boolean
}
export interface KitPickedFile {
  readonly name: string
  /** Bytes, or `null` when the platform could not say. */
  readonly size: number | null
  readonly mimeType: string | null
  /** Opaque: give it to `uploadFile` or `release`. Valid until released or the app closes. */
  readonly handle: string
}
export interface KitUploadRequest {
  /** Absolute URL (`useHubUrl()`). */
  readonly url: string
  /** Default `PUT`. */
  readonly method?: 'PUT' | 'POST'
  /** The plane's auth headers (`useAuthHeaders()`). */
  readonly headers?: Record<string, string>
}
export interface KitUploadProgress {
  readonly sent: number
  /** 0 when unknown. */
  readonly total: number
}
export interface KitUploadOptions {
  readonly onProgress?: (progress: KitUploadProgress) => void
  /** Aborting it cancels the transfer: the result is `cancelled`. */
  readonly signal?: AbortSignal
}
export type KitUploadFailure = 'http' | 'network' | 'cancelled' | 'unknown-handle'
/** `ok` is true for a 2xx answer. `body` is the answer's text (a refusal's `{ reason }` JSON lives there). Never a throw. */
export type KitUploadResult =
  | { readonly ok: true; readonly status: number; readonly body: string }
  | { readonly ok: false; readonly failure: KitUploadFailure; readonly status: number | null; readonly body: string }
export interface KitFileUpload {
  readonly pickFiles: (options?: KitPickOptions) => Promise<KitPickedFile[]>
  readonly uploadFile: (handle: string, request: KitUploadRequest, options?: KitUploadOptions) => Promise<KitUploadResult>
  /** Forget a picked file (and delete the phone's cache copy). Safe to call twice. */
  readonly release: (handle: string) => Promise<void>
  /** Web and Electron: register files dropped on the page; same descriptors as `pickFiles`. */
  readonly adoptFiles: (files: readonly File[]) => KitPickedFile[]
}
/** Host API 11: pick a file and stream it to a hub URL, never as base64. Absent on an older viewer: guard with `typeof useKitFileUpload === 'function'`. */
export declare const useKitFileUpload: (() => KitFileUpload) | undefined

export interface KitDropZoneProps {
  /** Dropped files, already registered: hand each `handle` to `uploadFile`. */
  readonly onFiles: (files: KitPickedFile[]) => void
  readonly disabled?: boolean
  readonly style?: StyleProp<ViewStyle>
  readonly children: (state: { active: boolean }) => ReactNode
}
/** Host API 11: a drop target for files on the web and Electron; a plain wrapper on a phone. Absent on an older viewer. */
export declare const KitDropZone: ((props: KitDropZoneProps) => ReactElement) | undefined

export type KitSharedFilesStatus = 'loading' | 'ready' | 'gone'
export interface KitSharedFiles {
  readonly files: readonly KitPickedFile[]
  /** `gone`: the inbox does not exist any more (released, swept after 24 h, or never written). */
  readonly status: KitSharedFilesStatus
}
/** Host API 15: the files a person sent to this app from the system share sheet (`useKitLaunchParams().share` is the id). A `null` id is `gone`. The handles are the ones `useKitFileUpload` takes. Absent on an older viewer. */
export declare const useKitSharedFiles: ((inboxId: string | null) => KitSharedFiles) | undefined

// --- host API 19: the media gallery of one notification ------------------------------------------
// Every export below is detected by presence (`typeof kit.MediaGallery === 'function'`); a viewer older than 19 lacks it.

export type GalleryKind = 'live' | 'still' | 'gif' | 'clip' | 'audio' | 'crop'
/** Which crop a `crop` item is: the label says "Person crop" / "Face crop" instead of plain "Crop". */
export type GalleryCropOf = 'person' | 'face'
export interface GalleryMissing {
  /** Why the file is gone, in the caller's words. Shown only through the `date`. */
  readonly reason: string
  /** When it was removed, already formatted for the person. */
  readonly date?: string
}
export interface GalleryItem {
  readonly id: string
  readonly kind: GalleryKind
  /** Bold line under the pane; absent = the kind's name. */
  readonly label?: string
  /** Already formatted. */
  readonly time?: string
  /** Already formatted (`1.2 MB`). */
  readonly size?: string
  /** Where it came from (a camera, a device). */
  readonly source?: string
  /** `0:12`, drawn on the tile. */
  readonly durationLabel?: string
  readonly cropOf?: GalleryCropOf
  /** The bytes (picture, gif, clip, audio). Live has none. */
  readonly url?: string
  /** A small picture for the tile and the pane poster; falls back to `url` on a still / crop. */
  readonly thumbUrl?: string
  readonly headers?: Record<string, string>
  readonly missing?: GalleryMissing
}
/** `loading` = not answered yet, `ready` = answered (possibly with nothing), `unknown` = the read failed. */
export type GalleryLoad = 'loading' | 'ready' | 'unknown'
export interface MediaGalleryProps {
  readonly items: readonly GalleryItem[]
  readonly load: GalleryLoad
  /** The signed-in person may delete files. Without it Delete is not drawn. */
  readonly canDelete: boolean
  /** A rejection is logged and raises a "could not share" notice. */
  readonly onShare: (item: GalleryItem) => void | Promise<void>
  readonly onSave: (item: GalleryItem) => void | Promise<void>
  /** Remove the file from the hub. A rejection is logged, raises a "could not delete" notice and keeps the file in place. */
  readonly onDelete: (item: GalleryItem) => void | Promise<void>
  readonly onRetry: () => void
  /** The live view was tapped. */
  readonly onStartLive: (item: GalleryItem) => void
  readonly testID?: string
}
/** Host API 19: the media of one notification as a pane, a file strip and an action row. Absent on an older viewer. */
export declare const MediaGallery: ((props: MediaGalleryProps) => ReactElement) | undefined
/** Host API 19: the order the files are always shown in. Absent on an older viewer. */
export declare const orderGalleryItems: ((items: readonly GalleryItem[]) => readonly GalleryItem[]) | undefined
/** Host API 19: the id the gallery selects first among ordered items, `null` when there are none. Absent on an older viewer. */
export declare const defaultSelectionId: ((ordered: readonly GalleryItem[]) => string | null) | undefined
export type GalleryActionId = 'share' | 'save' | 'fullscreen' | 'delete'
export interface GalleryActionState {
  readonly id: GalleryActionId
  readonly disabled: boolean
  readonly danger: boolean
}
export interface GalleryActionContext {
  readonly load: GalleryLoad
  /** The signed-in person may delete files of this notification. */
  readonly canDelete: boolean
}
/** Host API 19: the action row for the selected file, in display order. Absent on an older viewer. */
export declare const galleryActions: ((item: GalleryItem | null, context: GalleryActionContext) => readonly GalleryActionState[]) | undefined
export interface ActionButtonProps {
  readonly label: string
  /** An icon component taking `size` and `color` (a catalog icon component, not a name). */
  readonly icon: ComponentType<{ readonly size?: number; readonly color?: string }>
  readonly onPress: () => void
  readonly disabled?: boolean
  readonly danger?: boolean
  /** Host API 33: a spinner in place of the icon, no second press. */
  readonly busy?: boolean
  /** Host API 33: the icon beside the label, for a button alone in its row. */
  readonly inline?: boolean
  /** Layout only. */
  readonly style?: StyleProp<ViewStyle>
  readonly testID?: string
}
/** Host API 19: one tile of an action row, the icon above its label, at least 44 pt high. Absent on an older viewer. */
export declare const ActionButton: ((props: ActionButtonProps) => ReactElement) | undefined
export interface FileTileProps {
  readonly kind: GalleryKind
  readonly uri?: string
  readonly headers?: Record<string, string>
  readonly missing?: boolean
  readonly selected?: boolean
  readonly duration?: string
  readonly label: string
  readonly onPress?: () => void
  readonly style?: StyleProp<ViewStyle>
  readonly testID?: string
}
/** Host API 19: a file tile of the gallery strip. Absent on an older viewer. */
export declare const FileTile: ((props: FileTileProps) => ReactElement) | undefined

// --- host API 21: the generic pieces of a shell app ----------------------------------------------
// Each is detected by presence (`typeof kit.Button === 'function'`); a viewer older than 21 lacks it.

export type ButtonKind = 'primary' | 'secondary' | 'danger'
export type ButtonSize = 'md' | 'lg'
export interface ButtonProps {
  readonly label: string
  readonly onPress: () => void
  readonly kind?: ButtonKind
  readonly size?: ButtonSize
  readonly disabled?: boolean
  /** In flight: a spinner beside the label, and no second press. */
  readonly busy?: boolean
  /** Share a row equally with its siblings. */
  readonly grow?: boolean
  readonly testID?: string
}
/** Host API 21: the viewer's button. Absent on an older viewer. */
export declare const Button: ((props: ButtonProps) => ReactElement) | undefined

export type Progress = { readonly kind: 'known'; readonly fraction: number } | { readonly kind: 'unknown' }
export interface ProgressStripProps {
  readonly progress: Progress
  /** The track's width in px. */
  readonly width: number
  readonly color: string
  readonly trackColor: string
  readonly height: number
}
/** Host API 21: a progress bar; `unknown` is a sweeping segment. Absent on an older viewer. */
export declare const ProgressStrip: ((props: ProgressStripProps) => ReactElement) | undefined

export interface SaveDiscardBarProps {
  readonly onSave: () => void
  readonly onDiscard: () => void
  /** A line before the buttons (what is pending); the buttons fill the bar without it. */
  readonly message?: string
  /** Nothing to save: both buttons rest. Default true. */
  readonly dirty?: boolean
  /** The save is in flight: a spinner on Save, no Discard. */
  readonly saving?: boolean
  /** Save refused for a reason the form already says (an invalid field). */
  readonly saveDisabled?: boolean
  readonly testID?: string
}
/** Host API 21: the Save / Discard pair of an edit form. Absent on an older viewer. */
export declare const SaveDiscardBar: ((props: SaveDiscardBarProps) => ReactElement) | undefined

export interface KitRowProps {
  readonly label: string
  readonly description?: string
  readonly value?: string
  /** A catalog icon name, as on `MenuRow`; an unknown name draws the neutral Layers glyph. */
  readonly icon?: string
  readonly onPress?: () => void
  readonly danger?: boolean
  readonly right?: ReactNode
  readonly last?: boolean
  readonly leading?: ReactNode
  readonly selected?: boolean
  readonly disabled?: boolean
  readonly action?: boolean
  readonly footnote?: string
  /** The row is one option of a single choice: announced as a radio and trailed by a check when it is the chosen one, never by a chevron; `right` is not drawn. Added after host API 26 without a number of its own: always there from 27, ignored on an older host. */
  readonly checked?: boolean
  /** With `checked`: one of SEVERAL that may be chosen together, so announced as a checkbox. The look is the same. Added after host API 28 without a number of its own: always there from 29, ignored on an older host. */
  readonly multiple?: boolean
  /** With `checked`: a short mark before the check. Added with `multiple`. */
  readonly badge?: string
  /** The label wraps instead of ending in an ellipsis. Added with `checked`. */
  readonly wrap?: boolean
  readonly testID?: string
}
/** Host API 21: the settings row of a `Section` card. Absent on an older viewer. */
export declare const Row: ((props: KitRowProps) => ReactElement) | undefined

export interface ProgressRingProps {
  /** `0..1`, or `null` when how far is not known (a turning arc, no number announced). */
  readonly value: number | null
  /** The ring's outer size in px. Default 64. */
  readonly size?: number
  /** The stroke width in px. Default 6. */
  readonly strokeWidth?: number
  /** Drawn in the middle. */
  readonly children?: ReactNode
  /** What is progressing; read out with the value. */
  readonly label?: string
  readonly testID?: string
}
/** Host API 21: a progress ring. Absent on an older viewer. */
export declare const ProgressRing: ((props: ProgressRingProps) => ReactElement) | undefined

export type OptionState = 'idle' | 'chosen' | 'right' | 'wrong'
export interface OptionRowProps {
  readonly label: string
  readonly state: OptionState
  readonly onPress: () => void
  /** Not available (an answered question): dimmed, never pressable, announced as disabled. */
  readonly disabled?: boolean
  readonly testID?: string
}
/** Host API 21: one option of a question, a radio. Absent on an older viewer. */
export declare const OptionRow: ((props: OptionRowProps) => ReactElement) | undefined

export interface KitNetwork {
  readonly kind: 'wifi' | 'cellular' | 'ethernet' | 'other' | 'offline'
}
/** Host API 21: the kind of link this device is on, `null` until the platform answers. Absent on an older viewer: guard with `typeof useKitNetwork === 'function'`. */
export declare const useKitNetwork: (() => KitNetwork | null) | undefined

// --- host API 22: a file store for text ----------------------------------------------------------

export type KitFilesUnavailableWhy = 'no-scope' | 'no-file-system' | 'invalid-namespace'
export type KitFileInvalidNameWhy = 'empty' | 'too-long' | 'separator' | 'control-character' | 'reserved-prefix' | 'not-text'
export type KitFilesAvailability =
  | { readonly available: true; readonly maxFileBytes: number; readonly maxTotalBytes: number }
  | { readonly available: false; readonly why: KitFilesUnavailableWhy }
export type KitFileFailure =
  | { readonly ok: false; readonly reason: 'unavailable'; readonly why: KitFilesUnavailableWhy }
  | { readonly ok: false; readonly reason: 'invalid-name'; readonly why: KitFileInvalidNameWhy }
  | { readonly ok: false; readonly reason: 'too-large'; readonly bytes: number; readonly limitBytes: number }
  | { readonly ok: false; readonly reason: 'quota-exceeded'; readonly bytes: number; readonly usedBytes: number; readonly limitBytes: number }
  | { readonly ok: false; readonly reason: 'invalid-text' }
  | { readonly ok: false; readonly reason: 'too-many-files'; readonly count: number; readonly limit: number }
  | { readonly ok: false; readonly reason: 'disk-full' }
  | { readonly ok: false; readonly reason: 'io-error'; readonly message: string }
export type KitFileNotFound = { readonly ok: false; readonly reason: 'not-found' }
export type KitFileWriteResult = { readonly ok: true; readonly bytes: number } | KitFileFailure
export type KitFileReadResult = { readonly ok: true; readonly text: string; readonly bytes: number } | KitFileNotFound | KitFileFailure
export type KitFileRemoveResult = { readonly ok: true; readonly existed: boolean } | KitFileFailure
export interface KitFileEntry {
  readonly name: string
  readonly bytes: number
}
/** Sorted by name. */
export type KitFileListResult = { readonly ok: true; readonly files: readonly KitFileEntry[] } | KitFileFailure
export type KitFilesUsageResult = { readonly ok: true; readonly usedBytes: number; readonly limitBytes: number } | KitFileFailure
/** Nothing throws for an expected case: every answer is a value; check `ok` first. Limits are UTF-8 bytes. */
export interface KitFiles {
  readonly availability: KitFilesAvailability
  readonly write: (name: string, text: string) => Promise<KitFileWriteResult>
  readonly read: (name: string) => Promise<KitFileReadResult>
  readonly remove: (name: string) => Promise<KitFileRemoveResult>
  readonly list: () => Promise<KitFileListResult>
  readonly usage: () => Promise<KitFilesUsageResult>
}
/** Host API 22: a file store for text, scoped to the active hub, the signed-in user and `namespace`; `unavailable` on the web. Not for small values (`useKitStorage`). Absent on an older viewer: guard with `typeof useKitFiles === 'function'`. */
export declare const useKitFiles: ((namespace: string) => KitFiles) | undefined

// --- host API 36: photos a person adds to an app --------------------------------------------------

/** Where a photo can come from. */
export type KitImageSource = 'camera' | 'library' | 'files'

export type KitImageProblem = 'permission-denied' | 'type-not-supported' | 'too-large' | 'too-many' | 'storage-full' | 'failed'

export interface KitImage {
  /** Opaque. It is what a turn of `chat` names in `images`. */
  readonly id: string
  readonly width: number
  readonly height: number
}

export type KitImageFound =
  /** `uri` is for an image of this app, on this device, for as long as it is drawn. */
  | { readonly id: string; readonly state: 'here'; readonly uri: string }
  | { readonly id: string; readonly state: 'gone' }
  | { readonly id: string; readonly state: 'unread' }

export interface KitImagesAdded {
  readonly images: readonly KitImage[]
  /** What kept photos out, each one once. Empty, with no images: the person closed the picker. */
  readonly problems: readonly KitImageProblem[]
}

export interface KitImages {
  /** Where a photo can come from here, in the order to show them. Empty: draw no button. */
  readonly sources: readonly KitImageSource[]
  /** Only from a tap, and in a browser from the tap itself. Never more than `max`. */
  add(source: KitImageSource, max: number): Promise<KitImagesAdded>
  /** One answer per id, in the same order. */
  find(ids: readonly string[]): Promise<readonly KitImageFound[]>
  /** The app has these written down: they outlive this start of the app. `false`: not all of them do. */
  keep(ids: readonly string[]): Promise<boolean>
  /** `false`: one of them may still be here. */
  remove(ids: readonly string[]): Promise<boolean>
  /** The phone's settings of this app. `null` in a browser, which has none. */
  readonly openSystemSettings: (() => void) | null
}

/**
 * Host API 36: the photos of this hub, person and `namespace`. The app gets ids, sizes and an address to draw from,
 * never the original; every method answers with a value and none throws. Absent on an older viewer:
 * `typeof kit.useKitImages === 'function'`.
 */
export declare const useKitImages: ((namespace: string) => KitImages) | undefined
/** Host API 22: one file's cap, in UTF-8 bytes (1 MiB). Absent on an older viewer. */
export declare const KIT_FILE_MAX_BYTES: number | undefined
/** Host API 22: one app's cap, in UTF-8 bytes (20 MiB). Absent on an older viewer. */
export declare const KIT_FILES_MAX_TOTAL_BYTES: number | undefined
/** Host API 22: files per app (1000). Absent on an older viewer. */
export declare const KIT_FILES_MAX_COUNT: number | undefined
/** Host API 22: a file name's cap, in UTF-8 bytes (80). Absent on an older viewer. */
export declare const KIT_FILE_NAME_MAX_BYTES: number | undefined
/** Host API 36: `true` when this viewer deletes the files of `useKitFiles` once another person signs in on that hub, and everybody's when the hub is removed; the same person signing out and in keeps them. Absent on an older viewer, which never deletes them: keep nothing personal there without it. */
export declare const KIT_FILES_END_WITH_PERSON: true | undefined

// --- host API 23: a voice and ears for an app ----------------------------------------------------
// Speech needs a native release: a viewer on API 23 can still lack it. Check the export exists, keep declaring the
// API you need today (never 23), and expect `not-supported` from every call when the binary has no speech packages.

export type SpeechOutputAvailability = 'available' | 'language-missing' | 'not-supported'
export type SpeechAvailability = SpeechOutputAvailability | 'permission-denied'
export type SpeechInputAvailability = SpeechAvailability | 'permission-needed'
/** Said beside a status, never in place of one: the phone is not ready for this language now, and the system settings (dictation, the language's model) may change that. Word it as something to check, not a promise: iOS cannot tell it from a phone that will never recognise the language offline. */
export type SpeechInputReason = 'not-ready'
/** An availability with what the kit knows beyond the status. `reason` comes with `not-supported` on iOS and `language-missing` on Android. */
export interface SpeechInputReadiness {
  readonly status: SpeechInputAvailability
  readonly reason?: SpeechInputReason
}
/** `done` it finished; `stopped` another speak, `stop()`, leaving the screen or a recognition ended it; `busy` the audio belongs to something else; `error` a bad text or voice, or an engine that failed. */
export type SpeakStatus = 'done' | 'stopped' | 'busy' | 'error'
export interface SpeechVoice {
  readonly id: string
  readonly name: string
  readonly language: string
  readonly quality: 'default' | 'enhanced'
}
export interface SpeakInput {
  readonly text: string
  /** A BCP 47 tag (`de-DE`). */
  readonly language: string
  readonly voiceId?: string
  /** 1 is the system's normal speed; 0.25 to 2. */
  readonly rate?: number
}
export interface RecognizeInput {
  /** A BCP 47 tag (`de-DE`). */
  readonly language: string
  readonly maxAlternatives?: number
  /** Default 10 s, at most 60 s. */
  readonly timeoutMs?: number
  /** Bias recognition on iOS; ignored on Android. */
  readonly hints?: readonly string[]
}
export type RecognizeResult =
  | { readonly status: 'heard'; readonly transcript: string; readonly alternatives: readonly string[] }
  | { readonly status: 'nothing-heard' | 'cancelled' | 'busy' | 'error' }
  | SpeechInputReadiness
export interface KitSpeechOutput {
  /** Goes up each time the frame comes back to the screen; ask `availability` again then. */
  readonly revision: number
  readonly availability: (language: string) => Promise<SpeechOutputAvailability>
  readonly voices: (language: string) => Promise<readonly SpeechVoice[]>
  readonly speak: (input: SpeakInput) => Promise<SpeakStatus>
  /** Stops only what this hook instance started. */
  readonly stop: () => void
}
export interface KitSpeechInput {
  readonly revision: number
  /** Never asks for the microphone. */
  readonly availability: (language: string) => Promise<SpeechInputAvailability>
  /** The same answer with its `reason`. Never asks for the microphone, and reads the phone on every call. Added after host API 26 without a number of its own: check `typeof input.availabilityDetail === 'function'`. */
  readonly availabilityDetail?: (language: string) => Promise<SpeechInputReadiness>
  readonly recognizeOnce: (input: RecognizeInput) => Promise<RecognizeResult>
  /** Cancels only what this hook instance started. */
  readonly cancel: () => void
  /** Opens the system settings page of this app, where a refused permission is changed. Nothing happens in a browser. */
  readonly openPermissionSettings: () => Promise<void>
}
/** Host API 23: speak a text. Absent on an older viewer: guard with `typeof useSpeechOutput === 'function'`. */
export declare const useSpeechOutput: (() => KitSpeechOutput) | undefined
/** Host API 23: listen once. Absent on an older viewer: guard with `typeof useSpeechInput === 'function'`. */
export declare const useSpeechInput: (() => KitSpeechInput) | undefined

// --- host API 24: what a calendar and an intercom app need ---------------------------------------
// Every export below is additive and detected by presence (`typeof kit.useKitWalkie === 'function'`).

export interface TimeGridBlock {
  readonly id: string
  readonly startMin: number
  readonly endMin: number
  /** Lane among overlapping blocks, and how many lanes share the width. */
  readonly column: number
  readonly columns: number
  readonly title: string
  /** A second line when the block is tall enough. */
  readonly detail?: string
  /** A theme colour the caller resolved. */
  readonly color: string
}
export interface TimeGridStripItem {
  readonly id: string
  readonly title: string
  readonly detail?: string
  readonly color: string
}
export interface TimeGridColumn {
  readonly key: string
  readonly blocks: readonly TimeGridBlock[]
  /** All-day items of this column, drawn above the hours. */
  readonly strip: readonly TimeGridStripItem[]
}
export interface TimeGridProps {
  readonly columns: readonly TimeGridColumn[]
  /** The label of an hour of the day, in the app's clock. */
  readonly hourLabel: (hour: number) => string
  readonly allDayLabel: string
  /** Minutes into the day on the column that is today, to draw the now line there. */
  readonly now?: { readonly column: number; readonly minutes: number }
  readonly onBlockPress: (id: string) => void
  /** Hours' height in points. */
  readonly hourHeight?: number
  /** Where an empty grid opens, in minutes into the day. */
  readonly fallbackMinutes?: number
  /** Shown over the hours when no column has anything. */
  readonly empty?: ReactNode
  readonly testID?: string
}
/** Host API 24: day and week columns of timed blocks with an all-day strip. Absent on an older viewer. */
export declare const TimeGrid: ((props: TimeGridProps) => ReactElement) | undefined
/** Host API 24: the width of the hour labels' gutter. Absent on an older viewer. */
export declare const TIME_GRID_GUTTER: 48 | undefined
/** Host API 24: the default hour height of a `TimeGrid`. Absent on an older viewer. */
export declare const TIME_GRID_HOUR_HEIGHT: 40 | undefined

export interface Swatch<T extends string> {
  readonly id: T
  readonly color: string
  readonly label: string
}
export interface SwatchGridProps<T extends string> {
  readonly swatches: readonly Swatch<T>[]
  readonly selected: T | undefined
  readonly onSelect: (id: T) => void
  readonly testID?: string
}
/** Host API 24: a grid of colour swatches, one selected. Absent on an older viewer. */
export declare const SwatchGrid: (<T extends string>(props: SwatchGridProps<T>) => ReactElement) | undefined

/** React Native's `KeyboardTypeOptions`. */
export type TextFieldKeyboardType =
  | 'default'
  | 'number-pad'
  | 'decimal-pad'
  | 'numeric'
  | 'email-address'
  | 'phone-pad'
  | 'url'
  | 'ascii-capable'
  | 'numbers-and-punctuation'
  | 'name-phone-pad'
  | 'twitter'
  | 'web-search'
  | 'visible-password'

export interface TextFieldProps {
  readonly value: string
  readonly onChangeText: (next: string) => void
  /** What the field is, for the screen reader (and the empty field's hint when it has no `placeholder`). */
  readonly label: string
  readonly placeholder?: string
  /** One sentence saying what is wrong: the field turns danger and the sentence sits under it. */
  readonly error?: string
  /** Text after the value, inside the field (a unit). */
  readonly suffix?: string
  readonly keyboardType?: TextFieldKeyboardType
  readonly maxLength?: number
  readonly disabled?: boolean
  readonly testID?: string
}
/** Host API 24: the viewer's single-line text field. Absent on an older viewer. */
export declare const TextField: ((props: TextFieldProps) => ReactElement) | undefined

export interface SegmentOption<T extends string> {
  readonly value: T
  readonly label: string
}
export interface SegmentedControlProps<T extends string> {
  readonly options: readonly SegmentOption<T>[]
  readonly value: T
  readonly onChange: (value: T) => void
  /** `solid` (default) for a control inside a card; `glass` for a tab-level selector. */
  readonly variant?: 'solid' | 'glass'
  /** `md` (default), or `sm` for a control inside an anchored menu. */
  readonly size?: 'md' | 'sm'
}
/** Host API 24: equal-width segments, one chosen. Absent on an older viewer. */
export declare const SegmentedControl: (<T extends string>(props: SegmentedControlProps<T>) => ReactElement) | undefined

export interface ActionSheetAction {
  readonly id: string
  readonly label: string
  /** What happens, in one sentence. */
  readonly description?: string
  readonly tone?: 'neutral' | 'danger'
  readonly onPress: () => void
}
export interface ActionSheetProps {
  readonly visible: boolean
  readonly title: string
  readonly actions: readonly ActionSheetAction[]
  readonly onClose: () => void
  readonly testID?: string
}
/** Host API 24: a sheet of actions. Absent on an older viewer. */
export declare const ActionSheet: ((props: ActionSheetProps) => ReactElement) | undefined

export interface ErrorStateProps {
  readonly title: string
  readonly body?: string
  /** Offer Retry. */
  readonly onRetry?: () => void
  readonly retryTestID?: string
  /** Centre in the parent's whole box (default), or sit inline. */
  readonly fill?: boolean
  readonly testID?: string
}
/** Host API 24: a load that FAILED: the danger glyph and, when the page can, Retry. Absent on an older viewer. */
export declare const ErrorState: ((props: ErrorStateProps) => ReactElement) | undefined

export interface KitFilterChipProps {
  /** The question this facet answers ("Cameras", "Types"). */
  readonly label: string
  /** The ANSWER, shown after the label. Omitted for a chip that is an action rather than a facet. */
  readonly value?: string
  /** How many answers are picked, written after the label when there is one. Takes the place of `value`. */
  readonly count?: number
  /** Draw the arrow that says "this opens a menu". */
  readonly menu?: boolean
  /** True when this facet is actually narrowing something. */
  readonly active: boolean
  readonly onPress: () => void
  /** A catalog icon name; an unknown name draws the neutral Layers glyph. */
  readonly icon?: string
  /** The wrapper an anchored menu measures: a ref to the host view. Omit for a chip with no menu. */
  readonly anchorRef?: RefObject<unknown>
  readonly accessibilityLabel?: string
  /** Inert: rendered, dimmed, and unpressable. */
  readonly disabled?: boolean
  /** The chip sits on the elevated layer (a sheet). */
  readonly raised?: boolean
  /** `tab` for a chip that switches the list under it, announced as a tab. Default `button`. */
  readonly role?: 'button' | 'tab'
  /** Host API 33: drawn before the label; 18 pt or less keeps the chip's height. */
  readonly leading?: ReactNode
}
/** Host API 24: one facet of a filter bar, a pill that states its own selection. Absent on an older viewer. */
export declare const FilterChip: ((props: KitFilterChipProps) => ReactElement) | undefined

export interface KitSheetIconButtonProps {
  /** A catalog icon name; an unknown name draws the neutral Layers glyph. */
  readonly icon: string
  /** Accessible name: the action. */
  readonly label: string
  readonly onPress: () => void
  readonly tone?: 'neutral' | 'danger'
  readonly disabled?: boolean
  readonly testID?: string
}
/** Host API 24: the square icon button of a sheet header or a toolbar. Absent on an older viewer. */
export declare const SheetIconButton: ((props: KitSheetIconButtonProps) => ReactElement) | undefined
/** Host API 24: the side of a `SheetIconButton`, in points. Absent on an older viewer. */
export declare const SHEET_ICON_BUTTON_SIZE: 32 | undefined

/** Host API 24: the side gutter of a screen (16). Absent on an older viewer. */
export declare const SCREEN_GUTTER: 16 | undefined
/** Host API 24: control sizes (the drawn size `md`, the touch floor `lg`). Absent on an older viewer. */
export declare const CONTROL: { readonly sm: 28; readonly md: 34; readonly lg: 44 } | undefined
/** Host API 24: icon sizes. Absent on an older viewer. */
export declare const ICON: { readonly sm: 14; readonly md: 16; readonly lg: 18 } | undefined
/** Host API 24: a text style fragment that keeps digits a constant width. Absent on an older viewer. */
export declare const TABULAR: Pick<TextStyle, 'fontVariant'> | undefined
/** Host API 24: a `#rgb` / `#rrggbb` colour with an alpha of 0..1 (clamped); any other colour string is returned as it is. Absent on an older viewer. */
export declare const withAlpha: ((color: string, alpha: number) => string) | undefined
/** Host API 24: the BCP 47 tag the app speaks, with the device's region when it speaks the same language. Absent on an older viewer. */
export declare const useDateLocale: (() => string) | undefined
/** Host API 24: the seven weekday initials of a locale, Monday first. Absent on an older viewer. */
export declare const weekdayInitials: ((locale: string) => readonly string[]) | undefined
/** Host API 24: whether the window is tablet-proportioned, so a detail may sit beside its list. Absent on an older viewer. */
export declare const useKitWideDetailLayout: (() => boolean) | undefined

/** Host API 24: how long a native sheet needs to finish dismissing before another may be presented (450 ms). Absent on an older viewer. */
export declare const MODAL_DISMISS_SETTLE_MS: 450 | undefined
/** Host API 24: how much of the dismissal is left, 0 to `MODAL_DISMISS_SETTLE_MS`; 0 when `closedAtMs` is `null`. Wait it out before presenting the next sheet. Absent on an older viewer. */
export declare const remainingDismissMs: ((closedAtMs: number | null, nowMs: number) => number) | undefined
/** Host API 24: resolves after `ms` milliseconds. Absent on an older viewer. */
export declare const waitMs: ((ms: number) => Promise<void>) | undefined

/** `pending`: the hub has not answered who this session is. `unavailable`: the read failed, is waiting for the network, or the hub is disconnected; neither is `denied`. */
export type KitFeatureState = 'pending' | 'granted' | 'denied' | 'unavailable'
/** Host API 24: whether the signed-in user holds a feature (`calendars.edit`, ...; an admin holds all). Claim a refusal only from `denied`. Absent on an older viewer. */
export declare const useKitFeature: ((feature: string) => KitFeatureState) | undefined
/** Host API 24: like `useKitStorage`, keyed by the hub only, so one copy is shared by every person who opens the app on this device. Absent on an older viewer. */
export declare const useKitHubStorage: ((namespace: string) => KitStorage) | undefined
/** The screens of the viewer an app may open by name. */
export type KitHostScreen = 'personal-device-setup'
/** Host API 24: opens a screen the viewer owns, by name; `false` and nothing happens for any other name. Absent on an older viewer. */
export declare const useKitOpenHostScreen: (() => (screen: string) => boolean) | undefined

export type KitWalkieUnsupportedWhy = 'web' | 'no-native-module' | 'switched-off'
export type KitWalkieSupport =
  | { readonly status: 'checking' }
  | { readonly status: 'supported' }
  | { readonly status: 'unsupported'; readonly why: KitWalkieUnsupportedWhy }
export type KitWalkieTargetState = 'ready' | 'dnd' | 'unreachable'
export interface KitWalkieTarget {
  readonly key: string
  readonly kind: 'group' | 'device'
  readonly name: string
  readonly ownerName: string | null
  readonly state: KitWalkieTargetState
  readonly talkable: boolean
}
/** `unanswered` is a hub that did not answer, never "nobody to call". */
export type KitWalkieTargets =
  | { readonly status: 'pending' }
  | { readonly status: 'unanswered' }
  | { readonly status: 'answered'; readonly groups: readonly KitWalkieTarget[]; readonly devices: readonly KitWalkieTarget[] }
/** `missing`: this phone is not a personal device on the hub. */
export type KitWalkieRegistration = 'pending' | 'unknown' | 'registered' | 'missing'
export type KitWalkieTalk =
  | { readonly phase: 'idle' }
  | { readonly phase: 'starting' | 'talking' | 'refused'; readonly target: KitWalkieTarget }
export interface KitWalkie {
  readonly support: KitWalkieSupport
  readonly registration: KitWalkieRegistration
  readonly targets: KitWalkieTargets
  readonly doNotDisturb: boolean
  readonly canBeCalled: boolean
  readonly talk: KitWalkieTalk
  /** Takes a target's `key`; does nothing for a key outside the answered list or a target that is not `talkable`. Every `press` is followed by a `release`. */
  readonly press: (key: string) => void
  readonly release: () => void
  readonly dismissRefusal: () => void
  readonly setDoNotDisturb: (enabled: boolean) => void
  readonly refresh: () => void
}
/** Host API 24: the walkie-talkie: rows, a state and verbs; the native engine and the audio claim stay in the host. The floor is given back on `release`, on unmount, when the application leaves the foreground, when the app's frame is hidden and when the active hub changes. Absent on an older viewer: guard with `typeof useKitWalkie === 'function'`. */
export declare const useKitWalkie: (() => KitWalkie) | undefined

// --- host API 25: an app's own texts, both themes, a retry on the access read -------------------

/** One language's texts: a flat map of key to text (`{{name}}` slots; `key_one` / `key_other` plural forms). */
export type KitCatalog = Readonly<Record<string, string>>
/** The catalogues an app carries, by language code; English is required, it is the fallback. */
export type KitCatalogs = { readonly en: KitCatalog } & Readonly<Record<string, KitCatalog>>
/** `(key, vars?) => string`: the text of `key` in the app's language; a `count` in `vars` picks the plural form. */
export type KitCatalogText = (key: string, vars?: KitTextVars) => string
/** Host API 25: the app's own texts in the language the viewer speaks; falls back to `en`, then to the key. Pass a module constant (a new object builds a new instance every render). Absent on an older viewer. */
export declare const useKitCatalog: ((catalogs: KitCatalogs) => KitCatalogText) | undefined
/** Host API 25: asks the hub again after `useKitFeature` said `unavailable`; does nothing while the read is in flight. Absent on an older viewer. */
export declare const useKitFeatureRetry: (() => () => void) | undefined
/** Host API 25: the colours of both themes, whichever is active. Absent on an older viewer. */
export declare const KIT_THEME: Readonly<Record<ThemeMode, ColorTokens>> | undefined

// --- host API 26: five sections ------------------------------------------------------------------

/** Host API 26: how many sections of its own an app may hand to `AppSections`. Absent on an older viewer, which takes four: check `(kit.KIT_MAX_APP_SECTIONS ?? 4) >= 5`. It is 6 from host API 32 on. With five (six from host API 32 on) there is no Settings entry in the bar: put `useAppSectionsSettingsAction()` in each section's toolbar. */
export declare const KIT_MAX_APP_SECTIONS: 5 | 6 | undefined

// --- host API 27: the shell's assistant ----------------------------------------------------------
// One assistant for every app, detected by presence (`typeof kit.useKitAi === 'function'`). Every outcome is a value:
// nothing throws and no promise rejects. An app never names an engine or a model, it reads `reach`.

/** Where the text of a run goes: stays on this device, to the hub, or to the hub and from there to an online service. */
export type AiReach = 'device' | 'hub-local' | 'hub-cloud'
/** What the calling app allows. An app narrows, it never widens. */
export type AiReachLimit = 'any' | 'device-only'
/** What the person picked in the shell: device first then hub, only this device, or the hub. */
export type AiEngineChoice = 'automatic' | 'device' | 'hub'

/** Why nothing can run. Each one has a different next step for the person. */
export type AiUnavailableReason =
  /** No engine serves this task here. Every requirement answers this while the shell does not offer its Assistant page. */
  | 'not-supported'
  /** The system has a model, this device cannot run it. */
  | 'device-not-eligible'
  /** The system model is switched off in the system settings. */
  | 'system-setting-off'
  /** No engine serves a language of the request. */
  | 'language-not-supported'
  /** Supported, and the system has not downloaded it. */
  | 'language-missing'
  /** The hub has no model for people. */
  | 'hub-not-configured'
  /** The person does not hold the feature on the hub. */
  | 'hub-not-permitted'
  /** The sign-in to the hub ran out during a `chat`. The shell renews it; the person asks again. Never an availability. */
  | 'hub-session-renewing'
  /** The hub is the engine and it is not connected. */
  | 'hub-unreachable'
  /** The chat has a photo and no engine that may answer it can look at photos. Without the photo it could run. */
  | 'images-not-supported'
  /** Host API 36. The model picked for this conversation (`choice`) is not one the hub offers this person now. Another is never used in its place. */
  | 'model-not-available'
  /** The model runs at home and is being fetched to its node. It is there later: the person asks again. */
  | 'model-preparing'
  /** The person's engine choice and the app's reach limit leave nothing. */
  | 'excluded-by-choice'
  /** The person switched the assistant off. */
  | 'switched-off'

export interface AiLimits {
  /** Tokens of prompt plus answer; `null` when the engine does not say. */
  readonly contextTokens: number | null
  readonly maxInputChars: number
  readonly maxOutputChars: number
  /** The most texts one `translate` takes. */
  readonly maxBatch: number
}
/** What an engine takes of photos in a chat. */
export interface AiImageAbility {
  /** The most photos of one whole conversation. */
  readonly maxPerRun: number
  /** The most bytes of one photo, as it is sent. */
  readonly maxBytes: number
}
export interface AiCapabilities {
  /** `constrained`: the engine cannot emit anything outside the schema. `validated`: prompted, then checked. */
  readonly structured: 'constrained' | 'validated'
  /** `false`: `stream` delivers the whole text as one piece. */
  readonly incremental: boolean
  readonly offline: boolean
  /** `null`: the engine cannot look at photos. */
  readonly images: AiImageAbility | null
}

/**
 * `consent-needed`: call `requestConsent` from a tap. `preparing`: a model or a language is being made ready; it resolves
 * alone. `unknown`: an engine or the stored consent has not answered; draw a skeleton, then Retry, never "not available".
 */
export type AiAvailability =
  | { readonly state: 'available'; readonly reach: AiReach; readonly limits: AiLimits; readonly capabilities: AiCapabilities }
  | { readonly state: 'consent-needed'; readonly reach: AiReach }
  | { readonly state: 'preparing'; readonly reach: AiReach }
  | { readonly state: 'unavailable'; readonly reason: AiUnavailableReason }
  | { readonly state: 'unknown' }

/** What a chat needs of who answers it. */
export interface AiChatRequirement {
  readonly task: 'chat'
  readonly languages: readonly string[]
  /** `true` when ANY turn of the conversation has a photo, however old: the whole conversation is sent. */
  readonly images?: boolean
  readonly reach?: AiReachLimit
  /** Host API 36: the app's own name for the conversation, as in `AiChatInput`. */
  readonly conversation?: string
  /** Host API 36: the turns the chat will have. They say which photos are asked about, and whether there are earlier messages; `images` is then not needed. No text of them is sent or kept. */
  readonly turns?: readonly AiChatTurn[]
  /** Host API 36: who answers. Absent: automatic. It never goes past what the person set on the Assistant page. An older viewer ignores it: check `typeof ai.chatChoices === 'function'`. */
  readonly choice?: AiAbilityPicks
}

/** Host API 36: what a model may be used for. More may come: skip one you do not know. */
export type AiAbility = 'chat' | 'pictures' | 'talk' | 'read'
/** Host API 36: what a person picked, `auto`, or the id of an `AiChatChoice` (what the hub's `getChoices` answers for `chat` is handed over as it is). Absent is `auto`. A pick for anything else than `chat` is refused. */
export interface AiAbilityPicks {
  readonly chat?: string
}
/** Host API 36: whose account a model is used with: the house's, or the person's own. */
export type AiOwner = 'house' | 'mine'
/** Host API 36: who a person may pick for one ability. */
export interface AiAbilityChoices {
  readonly ability: AiAbility
  readonly choices: readonly AiChatChoice[]
}

/** Host API 36: one who may answer a conversation. */
export interface AiChatChoice {
  /** Opaque: keep it with the conversation and hand it back in `choice`. `device`, or the hub's own id of the model, the same as in the hub's `getChoices` and `setChoice`. One that is gone may be handed back too: it is `model-not-available`, and nobody answers in its place. */
  readonly id: string
  /** What the person reads, in their language or in the hub's words. */
  readonly label: string
  /** Where the text goes. `null`: the hub has not said. */
  readonly reach: AiReach | null
  /** The kind of provider behind it, in the hub's words. */
  readonly provider: string | null
  /** `null`: this device. */
  readonly owner: AiOwner | null
  /** Its provider may use what is sent to improve its models. */
  readonly usesYourData: boolean
  /** `null`: it cannot look at photos, or has not said that it can. The hub's own model for photos answers those of its conversations. */
  readonly images: AiImageAbility | null
  /** What it may be used for; one the hub does not name is off. */
  readonly abilities: readonly AiAbility[]
  /** What else the hub lets this model do, in the hub's own words; the shell acts on none of them. */
  readonly features: readonly string[]
  readonly contextTokens: number | null
  /** Whether `ext` of a chat reaches it. */
  readonly takesExt: boolean
  /** What `availability` answers to the same requirement with this one picked. It says why it cannot be used, or what it needs first. */
  readonly availability: AiAvailability
}

export type AiJsonValue = string | number | boolean | null | readonly AiJsonValue[] | AiJsonObject
export interface AiJsonObject {
  readonly [key: string]: AiJsonValue
}
/** Host API 36: a line of the hub's answer whose type the shell does not know. Data of the hub: read it field by field. */
export interface AiChatLine extends AiJsonObject {
  readonly type: string
}

/** `languages`: BCP 47 tags of every language of the text and of the wanted answer. */
export type AiRequirement =
  | { readonly task: 'generate'; readonly languages: readonly string[]; readonly reach?: AiReachLimit }
  | { readonly task: 'translate'; readonly from: string; readonly to: string; readonly reach?: AiReachLimit }
  | AiChatRequirement

export interface AiGenerateInput {
  readonly instructions?: string
  readonly prompt: string
  /** BCP 47 tags of every language in the prompt and of the wanted answer. */
  readonly languages: readonly string[]
  /** Reduced to the engine's own limit before the run. */
  readonly maxOutputChars?: number
  readonly reach?: AiReachLimit
}
export interface AiStructuredInput<TSchema> extends AiGenerateInput {
  readonly schema: TSchema
}
export interface AiStreamInput extends AiGenerateInput {
  /** The whole text so far, so a listener that misses one piece misses nothing. */
  readonly onText: (textSoFar: string) => void
}
export interface AiTranslateInput {
  readonly texts: readonly string[]
  readonly from: string
  readonly to: string
  /** The sentence a single word came from; used by an engine that can. */
  readonly context?: string
  readonly reach?: AiReachLimit
}
export interface AiChatTurn {
  readonly role: 'person' | 'assistant'
  readonly text: string
  /** Kit image ids, on a turn of the person only. Never bytes. */
  readonly images?: readonly string[]
}
export interface AiChatProgress {
  /** `thinking`: the run started and no word has come. `writing`: `text` is what has been written. */
  readonly phase: 'thinking' | 'writing'
  /** The whole text so far; empty while thinking. */
  readonly text: string
}
export interface AiChatInput {
  readonly instructions?: string
  /** The conversation, oldest first. The last turn is the person's: the one to answer. */
  readonly turns: readonly AiChatTurn[]
  /** BCP 47 tags of every language of the conversation and of the wanted answer. */
  readonly languages: readonly string[]
  /** Reduced to the engine's own limit before the run. */
  readonly maxOutputChars?: number
  readonly reach?: AiReachLimit
  /** Host API 36: who answers: that one, or the chat fails with the reason. A photo it cannot look at is answered by the hub's own model for photos, and never leaves this device when this device was picked. Absent: automatic. */
  readonly choice?: AiAbilityPicks
  /** Host API 36: the app's own name for the conversation, 1 to 200 characters, the same as long as it lasts and never reused. What was agreed to under it stays on this device; a hub that answers the chat is told the name, never the app's id. Without it a photo cannot go online, and the person is not told that the earlier messages of a conversation go too. */
  readonly conversation?: string
  /** Host API 36: for the hub, untouched: a plain JSON object of at most 64 KiB (`error` otherwise). The result says whether it was sent. */
  readonly ext?: AiJsonObject
  /** Host API 36: every line of the hub's answer whose type the shell does not know, in its place among the others. */
  readonly onLine?: (line: AiChatLine) => void
  readonly onProgress: (progress: AiChatProgress) => void
}

/** Host API 36: a limit of one person on the hub. */
export type AiPersonLimit = 'runs-per-minute' | 'tokens-per-day'
export type AiFailure =
  /** `invalid-output`: a structured answer that does not fit its schema. `busy`: another run holds the one model. */
  | { readonly status: 'cancelled' | 'busy' | 'error' | 'invalid-output' }
  | { readonly status: 'refused'; readonly by: 'guardrail' | 'model' }
  | { readonly status: 'too-long'; readonly limits: AiLimits }
  /** Host API 36: `reason` and `retryAt` are there only when every free account the hub may use rests. `retryAt`: when the first is back, in ms since 1970; `null` when nobody knows. `limit` is there only when the hub says which limit of the person it is. */
  | { readonly status: 'limit-reached'; readonly retryAfterMs: number | null; readonly reason?: 'quotas-resting'; readonly retryAt?: number | null; readonly limit?: AiPersonLimit }
  /** Host API 36: `for` is there only for a chat. `home`: the data of the house. The shell asks about it and a no goes on without that data; this status comes only when nobody answered. */
  | { readonly status: 'consent-needed'; readonly reach: AiReach; readonly for?: 'text' | 'images' | 'home' }
  | { readonly status: 'unavailable'; readonly reason: AiUnavailableReason }

export interface AiTextResult {
  readonly text: string
  /** The answer was cut at the output limit. */
  readonly truncated: boolean
}
export interface AiValueResult {
  /** Checked against the schema by the shell; the app still parses it. */
  readonly value: unknown
}
export interface AiTranslateResult {
  /** One per input text, in the same order. All or nothing. */
  readonly texts: readonly string[]
  /** `model`: a language model translated, not a translation engine. An app labels the text accordingly. */
  readonly engine: 'translator' | 'model'
}
export interface AiChatResult extends AiTextResult {
  /** How many of the oldest turns the engine did not get, because the conversation did not fit. */
  readonly droppedTurns: number
  /** Host API 36. There only when the chat had an `ext`. `not-taken`: this device answered, or a hub that does not read one. */
  readonly ext?: 'sent' | 'not-taken'
  /** Host API 36. The model wanted the data of the house and answered without a part of it. Absent: nothing was left out. Not a failure: say it softly, if at all. */
  readonly homeLeftOut?: AiHomeLeftOut
}
/** Host API 36. `declined`: the person said no. `nobody-asked`: there was nobody to ask. `other`: a later hub has a reason of its own. */
export type AiHomeLeftOut = 'declined' | 'nobody-asked' | 'other'

/** `reach`: where the text really went. Host API 36: `answeredBy` is the model of the hub that answered, when the hub names it. `id` is the one of its `AiChatChoice`. */
export type AiDone<T> = { readonly status: 'done'; readonly reach: AiReach; readonly answeredBy?: AiAnsweredBy } & T
export interface AiAnsweredBy {
  readonly id: string
  readonly label: string
}
/** One run: its result, and the way to stop it. `cancel` after the end does nothing. */
export interface AiRun<T> {
  readonly result: Promise<AiDone<T> | AiFailure>
  cancel(): void
}
export type AiConsentAnswer = 'granted' | 'declined'

/** A value of a schema with no structure of its own. */
export type KitAiSchemaLeaf =
  | { readonly type: 'string'; readonly maxLength?: number }
  | { readonly type: 'enum'; readonly values: readonly string[] }
  | { readonly type: 'integer' | 'number'; readonly minimum: number; readonly maximum: number }
  | { readonly type: 'boolean' }
export interface KitAiSchemaLeafObject {
  readonly type: 'object'
  readonly properties: Readonly<Record<string, KitAiSchemaLeaf>>
}
export interface KitAiSchemaArray {
  readonly type: 'array'
  readonly items: KitAiSchemaLeaf | KitAiSchemaLeafObject
  readonly maxItems?: number
}
/**
 * The schema of a structured answer: the hub's closed subset (`AiSchema` of `@dominevo/types`), NOT free JSON Schema. An
 * object declares 1 to 24 properties, every one is required, and an unknown keyword makes the run end with `error`.
 */
export interface KitAiSchema {
  readonly type: 'object'
  readonly properties: Readonly<Record<string, KitAiSchemaLeaf | KitAiSchemaArray | KitAiSchemaLeafObject>>
}

export interface KitAi<TSchema> {
  /** Never asks for consent, never downloads, never sends text. Call it in render. */
  availability(requirement: AiRequirement): AiAvailability
  /** Rises when an answer of `availability` may have changed: read it again. */
  readonly revision: number
  /** Only from a tap. */
  requestConsent(requirement: AiRequirement): Promise<AiConsentAnswer>
  generate(input: AiGenerateInput): AiRun<AiTextResult>
  structured(input: AiStructuredInput<TSchema>): AiRun<AiValueResult>
  stream(input: AiStreamInput): AiRun<AiTextResult>
  translate(input: AiTranslateInput): AiRun<AiTranslateResult>
  /** One answer to a whole conversation. When it does not fit, the oldest exchanges are left out, never the last turn. Added after host API 28 without a number of its own: always there from 29, on 27 and 28 check `typeof ai.chat === 'function'`. */
  chat(input: AiChatInput): AiRun<AiChatResult>
  /** Host API 36: who may be picked, per ability (today `chat`); this device first. An ability is listed only while one of its choices can be used: no group, no setting. Never sends text. Read it again when `revision` rises. Absent on an older viewer: guard with `typeof ai.chatChoices === 'function'`, which also stands for `choice`, `conversation`, `ext` and `onLine`. */
  readonly chatChoices?: (requirement: AiChatRequirement) => readonly AiAbilityChoices[]
  /** The shell's page where the person changes the assistant. Opens nothing while the shell does not offer that page: build no flow on it. */
  openSettings(): void
}
/** Host API 27: the shell's assistant. A run is `cancelled` when the app is hidden, the shell goes to the background, the caller unmounts, or the person or the hub changes. Absent on an older viewer: guard with `typeof useKitAi === 'function'`. */
export declare const useKitAi: (() => KitAi<KitAiSchema>) | undefined

// --- host API 28: keys the desktop window's menu would take --------------------------------------

/** Ctrl plus one letter. Ctrl+Q (quit) is not offered. */
export type KitKeepableKey = 'ctrl+a' | 'ctrl+c' | 'ctrl+m' | 'ctrl+r' | 'ctrl+v' | 'ctrl+w' | 'ctrl+x' | 'ctrl+y' | 'ctrl+z'
export interface KitKeptKeys {
  /** The shell can keep keys for an app. `false` on a phone, in a browser and in an older desktop shell, where the hook does nothing. */
  readonly supported: boolean
  /** The caller's keys the shell said it holds. Empty until the shell answers, while not active, and on macOS. The last answer, not a live reading. */
  readonly held: readonly KitKeepableKey[]
}
/** Host API 28: every key an app may keep, sorted. Absent on an older viewer. */
export declare const KIT_KEEPABLE_KEYS: readonly KitKeepableKey[] | undefined
/** Host API 28: keeps `keys` from the desktop window's menu while `active` is true, the caller is mounted and its app is on screen (a terminal needs Ctrl+R and Ctrl+W). Pass `active` from the surface's own focus. Absent on an older viewer: guard with `typeof useKitKeepKeys === 'function'`. */
export declare const useKitKeepKeys: ((keys: readonly KitKeepableKey[], active: boolean) => KitKeptKeys) | undefined

// --- host API 29: the notification rules of the apps ---------------------------------------------
// The rules an app declares on the hub (its `app-rules` capability), as a page, a form and the calls behind them. Every
// export is detected by presence (`typeof kit.AppRulesPage === 'function'`).

export type RuleConfig = Readonly<Record<string, unknown>>
export interface AppRuleKind {
  readonly kindId: string
  readonly label: string
  readonly description?: string
  /** The full explanation, for its form. */
  readonly help?: string
  /** Who it is for; absent = everyone. */
  readonly audience?: 'everyone' | 'admin'
  readonly icon: string
  /** `admin`: a house rule, which belongs to nobody. */
  readonly level: 'personal' | 'admin'
  readonly houseRules?: 'admin' | 'readable'
  readonly cardinality: 'many' | 'one-per-person'
  readonly feature?: string
  /** The settings schema as the app declared it. */
  readonly form: Readonly<Record<string, unknown>>
  readonly defaults: RuleConfig
  readonly deviceFields?: readonly string[]
  readonly targetFields?: readonly string[]
  readonly canTest: boolean
  readonly canCreate: boolean
}
/** Where a rule sends. An empty `ids` means nobody: nothing is sent. `own-devices`: the devices of the rule's owner. `not-shown`: somewhere this person is not told. */
export type AppRuleTargets =
  | { readonly kind: 'own-devices' }
  | { readonly kind: 'ids'; readonly ids: readonly string[] }
  | { readonly kind: 'not-shown' }
/** Host API 30: a destination a rule names, as the hub knows it. With `enabled: false` it receives nothing. */
export interface AppRuleKnownTarget {
  readonly id: string
  readonly label: string
  readonly enabled: boolean
}
/** A rule as a change answers it: without the addon, which the caller named. */
export interface SourceRule {
  readonly id: string
  readonly kindId: string
  readonly name: string
  readonly enabled: boolean
  /** `null`: a house rule. */
  readonly ownerUserId: string | null
  readonly config: RuleConfig
  readonly rev: number
  readonly targets: AppRuleTargets
  /** Host API 30: what the hub knows of every id in `targets`. Present: an id missing here is gone. Absent (an older hub, a failed read): nothing is proven gone. */
  readonly knownTargets?: readonly AppRuleKnownTarget[]
  readonly summary?: string
  readonly readOnly?: boolean
  readonly lastSentAt?: number
  readonly createdAt: number
  readonly updatedAt: number
}
export interface AppRule extends SourceRule {
  readonly addonId: string
  /** Only for an administrator, when it is known. */
  readonly ownerName?: string
}
/** `partial`: some kinds or rules were left out. `unavailable`: the app did not answer, so its rules are missing, not absent. */
export type AppRuleStatus = 'ok' | 'partial' | 'unavailable'
export interface AppRuleSourceView {
  readonly addonId: string
  readonly status: AppRuleStatus
  /** With `partial`: how many were left out in all; `null` when that is not known. */
  readonly skipped: number | null
  /** For an administrator, the ids of the ones the hub left out. */
  readonly skippedIds: readonly string[]
  readonly kinds: readonly AppRuleKind[]
}
export interface AppRuleTargetOption {
  readonly id: string
  readonly label: string
  readonly kindId?: string
  /** Host API 30: `false` for a destination that is switched off. Absent: not known. */
  readonly enabled?: boolean
}

/** The refusals a screen treats apart; every other one is `other`, with the hub's message. */
export type RuleRefusalReason = 'target-not-allowed' | 'read-only' | 'rule-unreadable' | 'other'
/** What came of a change. Only `saved` and `done` mean it was made. */
export type RuleOutcome =
  /** The hub holds this rule now. */
  | { readonly kind: 'saved'; readonly rule: SourceRule }
  /** Done, and there is no rule to show for it. */
  | { readonly kind: 'done' }
  /** Not saved. Messages by form field (dotted for a nested one). */
  | { readonly kind: 'invalid'; readonly issues: ReadonlyMap<string, readonly string[]> }
  /** Not saved: the rule changed meanwhile, and this is what the hub holds. */
  | { readonly kind: 'conflict'; readonly rule: SourceRule }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'refused'; readonly reason: 'device-not-visible'; readonly code: string; readonly message: string; readonly deviceIds: readonly number[] }
  | { readonly kind: 'refused'; readonly reason: RuleRefusalReason; readonly code: string; readonly message: string }
  /** The call failed, was not sent, or its answer cannot be read: whether the hub took the change is not known. Never sent again by itself. */
  | { readonly kind: 'no-answer' }

export interface AppRulesOptions {
  /** Only this addon's rules and kinds. */
  readonly addonId?: string
  /** `mine`: the person's own rules. `all`: everything the hub shows them; for an administrator, every rule. */
  readonly scope: 'mine' | 'all'
  /** Administrators only: whom new rules are for, and whose destinations are offered (absent: the administrator's own). A person's own session ignores it. */
  readonly ownerUserId?: string
}
export interface AppRulesData {
  readonly status: 'ready'
  readonly rules: readonly AppRule[]
  /** Every addon the hub named, the ones that did not answer included. */
  readonly sources: readonly AppRuleSourceView[]
  /** What a destination field may choose from; `null`: could not be read. */
  readonly targetOptions: readonly AppRuleTargetOption[] | null
  /** Unreadable entries that name no addon. */
  readonly unplaced: number
  /** The last read failed: these are the values of the one before it. */
  readonly refreshFailed: boolean
}
/** `pending`: not answered yet. `failed`: it did not, or cannot now. `absent`: this hub has no rules of apps, which is not an empty list: an empty list is `ready` with no `rules`. */
export type AppRulesState = { readonly status: 'pending' | 'failed' | 'absent' } | AppRulesData
export interface SaveAppRule {
  readonly addonId: string
  readonly kind: AppRuleKind
  /** The rule as it was read; `null` makes a new one. */
  readonly rule: AppRule | null
  readonly name: string
  readonly enabled: boolean
  /** Only the settings that changed: the hub keeps the others. */
  readonly config: RuleConfig
}
export interface TestAppRule {
  readonly addonId: string
  readonly kind: AppRuleKind
  /** Every setting of the rule, not a patch: the hub fills what is missing from the kind's defaults, not from a stored rule. */
  readonly config: RuleConfig
}
/** The changes never throw: each answers one `RuleOutcome`. */
export interface AppRules {
  readonly state: AppRulesState
  /** Reads the hub again; the known values stay up meanwhile. */
  readonly retry: () => void
  readonly save: (change: SaveAppRule) => Promise<RuleOutcome>
  readonly setEnabled: (rule: AppRule, enabled: boolean) => Promise<RuleOutcome>
  readonly remove: (rule: AppRule) => Promise<RuleOutcome>
  /** Sends once, now, what a rule with these settings would send. Nothing is stored. */
  readonly test: (request: TestAppRule) => Promise<RuleOutcome>
}
/** Host API 29: the notification rules of one app or of all of them, and the changes a person makes to them. With scope `'all'` and a `RuleForm`, pass `ownerUserId`, the owner of the open rule: without it an administrator's form offers the administrator's own destinations and shows the owner's as no longer available. Absent on an older viewer. */
export declare const useAppRules: ((options: AppRulesOptions) => AppRules) | undefined

export interface TargetsText {
  readonly text: string
  readonly hint?: string
  /** Chosen, and no longer among the choices. They stay chosen until the person removes them. */
  readonly goneIds: readonly string[]
  /** The rule reaches nobody: draw `text` as a warning on a rule that is on. */
  readonly sendsNothing?: true
}
/** `options`: the `targetOptions` of `useAppRules`. `isMine`: the rule belongs to the person who reads it. `knownTargets` (host API 30): the rule's own; without it nothing is called gone. An older host ignores it. */
export type RuleTargetsText = (
  targets: AppRuleTargets,
  options: readonly AppRuleTargetOption[] | null,
  isMine: boolean,
  knownTargets?: readonly AppRuleKnownTarget[],
) => TargetsText
/** Host API 29: where a rule sends, in the shell's words, for an app that draws its own list of rules. Absent on an older viewer. */
export declare const useRuleTargetsText: (() => RuleTargetsText) | undefined
/** Host API 29: reads the hub's answer to a change, for an app that calls the `appRules` capability itself; an answer it cannot read is `no-answer`. Absent on an older viewer. */
export declare const changeOutcome: ((raw: unknown) => RuleOutcome) | undefined

/** What an app says about a field of its own kind: the form's schema cannot. */
export interface RuleFieldHint {
  /** What a multiple choice with nothing chosen means ("All"). Without it the form says that none is chosen. */
  readonly emptyText?: string
  /** The key of another field: this one rests while that one holds something. */
  readonly restsWhile?: string
}
/** The app's own words in place of the general ones ("Edit digest"). */
export interface RuleFormWords {
  readonly newTitle?: string
  readonly editTitle?: string
  readonly name?: string
  readonly delete?: string
}
export interface RuleDraft {
  readonly name: string
  readonly enabled: boolean
  /** Only the settings that changed. */
  readonly config: RuleConfig
}
export interface RuleFormProps {
  readonly visible: boolean
  readonly kind: AppRuleKind
  /** The rule as it is stored NOW; `null` makes a new one. */
  readonly rule: SourceRule | null
  /** What a destination field offers; `null`: could not be read. They must be those of the rule's owner (`ownerUserId` of `useAppRules`). */
  readonly targetOptions: readonly AppRuleTargetOption[] | null
  readonly onSave: (draft: RuleDraft) => Promise<RuleOutcome>
  /** Absent: no Delete. The form asks before it calls. */
  readonly onDelete?: () => Promise<RuleOutcome>
  /** Gets EVERY setting as the form holds it, not a patch. Offered only for a kind that can be tested. */
  readonly onTest?: (config: RuleConfig) => Promise<RuleOutcome>
  readonly onClose: () => void
  readonly words?: RuleFormWords
  /** By field key. A schema cannot say that an empty choice means "All": pass `emptyText` for such a field. */
  readonly fieldHints?: Readonly<Record<string, RuleFieldHint>>
}
/** Host API 29: one notification rule, new or stored, in a sheet drawn from the form its kind declares. It keeps the draft on every outcome but `saved` and `done`. Absent on an older viewer. */
export declare const RuleForm: ((props: RuleFormProps) => ReactElement | null) | undefined

export interface AppRulesPageProps {
  /** Only this app's rules. */
  readonly addonId?: string
  /** With `addonId`: the app's name, for the card that says it is not answering. */
  readonly title?: string
}
/** Host API 29: the notification rules of one app or of all of them, as the body of a screen, without a header. Absent on an older viewer: guard with `typeof AppRulesPage === 'function'`. */
export declare const AppRulesPage: ((props: AppRulesPageProps) => ReactElement) | undefined

// --- host API 31: a PDF on the screen -------------------------------------------------------------

/** Host API 31: where the file is: an address (absolute, or a path on the connected hub), or its bytes. Hold `bytes` in state or a memo. */
export type KitPdfSource = { readonly url: string } | { readonly bytes: Uint8Array }
/** Host API 31: why a PDF is not shown. */
export type KitPdfFailure =
  | { readonly why: 'damaged' | 'password' | 'tooManyPages' | 'failed' }
  /** `size` is `null` when nobody said it. */
  | { readonly why: 'tooLarge'; readonly size: number | null; readonly limit: number }
  /** The file did not arrive. `reason` is the hub's word for it, when it gave one. */
  | { readonly why: 'unreachable'; readonly status: number | null; readonly reason: string | null }
export interface KitPdfAction {
  readonly label: string
  readonly onPress: () => void
}
export interface KitPdfViewProps {
  readonly source: KitPdfSource
  /** Files above it are not opened. Default and most: 25 MB. */
  readonly maxBytes?: number
  /** Let a web link in the file be tapped; the address is shown and confirmed before it opens outside. Default off. */
  readonly webLinks?: boolean
  /** Called for "Retry" instead of reading the same address again: for a one-time address, give a new `source`. */
  readonly onRetry?: () => void
  /** What else the person can do when the file cannot be shown (Download, Share): two are drawn, one beside "Retry". */
  readonly failureActions?: readonly KitPdfAction[]
  /** The caller's own words for a failure, such as a refusal of its server; `undefined` keeps the kit's. */
  readonly failureText?: (failure: KitPdfFailure) => string | undefined
  readonly testID?: string
}
/** Host API 31: a PDF on the screen, with a page counter and zoom. Fills its parent, which needs a height. Absent on an older viewer: guard with `typeof KitPdfView === 'function'`. */
export declare const KitPdfView: ((props: KitPdfViewProps) => ReactElement) | undefined

// --- host API 32: six entries in the bar ---------------------------------------------------------

/** Where the app's Settings is: an entry of the bar, the toolbar action, or nowhere (nothing in it for this user). */
export type KitAppSettingsPlacement = 'entry' | 'action' | 'none'
/** Host API 32: where the app's Settings is, so an app never counts sections. Call it inside `AppSections`; outside it is `none`. Absent on an older viewer: `useAppSectionsSettingsAction` alone is enough there. */
export declare const useAppSectionsSettingsPlacement: (() => KitAppSettingsPlacement) | undefined

// --- host API 33: a list that is searched with mistakes, chosen from and swiped ------------------

/** Host API 33: how well one text matches: 0 is best, higher is worse, `null` is no match. Absent on an older viewer. */
export declare const fuzzyScore: ((text: string, query: string) => number | null) | undefined
/** Host API 33: the items that match, best first; an empty query returns every item as it was. `textOf` may give several texts, the best one counts. Absent on an older viewer: `matchesQuery` is enough there. */
export declare const fuzzySearch: (<T>(items: readonly T[], query: string, textOf: (item: T) => string | readonly (string | null | undefined)[]) => readonly T[]) | undefined
export interface SelectionBarAction {
  readonly id: string
  /** Already translated; says what it does, with the count when there is one. */
  readonly label: string
  /** A `KitIconName`. */
  readonly icon: string
  readonly onPress: () => void
  readonly disabled?: boolean
  readonly destructive?: boolean
  /** Running: a spinner in place of the glyph, no second press. */
  readonly busy?: boolean
}
export interface SelectionBarProps {
  /** Up to 4: none draws no bar, one is a full-width button, two to four are equal tiles. A fifth is refused in development, dropped in production. */
  readonly actions: readonly SelectionBarAction[]
  /** One line under the actions. */
  readonly note?: string
  /** Default true. Keep the bar mounted and switch this, so the page is not remounted. */
  readonly visible?: boolean
  /** Host API 40. `soft`: an icon over each word, no boxes inside the panel, and no button as wide as the bar for a single action. Default `boxed`; an older host ignores it. */
  readonly look?: SelectionBarLook
  /** The page the bar floats over; its bottom inset already counts the bar. */
  readonly children: ReactNode
  readonly testID?: string
}
export type SelectionBarLook = 'boxed' | 'soft'
/** Host API 33: what can be done with the chosen items, over the lower edge of the page. Absent on an older viewer: guard with `typeof SelectionBar === 'function'`. */
export declare const SelectionBar: ((props: SelectionBarProps) => ReactElement) | undefined
export interface SwipeRowProps {
  /** One or two; a third is refused in development and dropped in production. */
  readonly actions: readonly DataListMenuItem[]
  /** Default true; `false` while the list is choosing. */
  readonly enabled?: boolean
  readonly children: ReactNode
  readonly testID?: string
}
/** Host API 33: the swipe of `DataListRow` around a row of your own. Give it the item's id as its `key`. Absent on an older viewer. */
export declare const SwipeRow: ((props: SwipeRowProps) => ReactElement) | undefined
export interface SwipeAccessibilityEvent {
  readonly nativeEvent: { readonly actionName: string }
}
export interface SwipeAccessibilityProps {
  readonly accessibilityActions: readonly { readonly name: string; readonly label?: string }[]
  readonly onAccessibilityAction: (event: SwipeAccessibilityEvent) => void
}
/** Host API 33: the same actions for a screen reader; spread it on the pressable row inside `SwipeRow`. Absent on an older viewer. */
export declare const swipeAccessibility: ((actions: readonly DataListMenuItem[]) => SwipeAccessibilityProps) | undefined

// --- host API 34: open a device of the home ------------------------------------------------------

/** `opened`: the page is opening. `pending`: not now, the device list has not answered or the app is not on screen; never "missing". `unavailable`: the list answered and this person has no such device. */
export type KitOpenDeviceResult = 'opened' | 'pending' | 'unavailable'
export interface KitOpenDeviceOptions {
  /** Epoch ms: opens a camera at that recorded moment, live with a notice when it is not available. Ignored for any other device. */
  readonly atMs?: number
}
export type KitOpenDevice = (deviceId: number, options?: KitOpenDeviceOptions) => KitOpenDeviceResult
/** Host API 34: opens the page of a device; Back returns to the app as it was. The host picks the page. Meanwhile `useKitFrameActive()` is `false` and the app stops its own sound. Absent on an older viewer: decide once at module level with `typeof kit.useKitOpenDevice === 'function'`. */
export declare const useKitOpenDevice: (() => KitOpenDevice) | undefined

// --- host API 35: the page an app had open ------------------------------------------------------

/** Short, plain JSON. */
export type KitPlaceValue = string | number | boolean | readonly KitPlaceValue[] | { readonly [member: string]: KitPlaceValue | null | undefined }
export interface KitPlace {
  /** `false` while what was remembered is not read yet: neither a place nor "none". It becomes `true` within a second. */
  readonly ready: boolean
  /** The place, or `null` for none. It may come from an older version of the app: check it before using it. */
  readonly value: unknown
  /** The person is here now; `null`: nowhere to come back to. Never throws, and stays the same function until a link opens the app. */
  readonly set: (value: KitPlaceValue | null) => void
}
/** Host API 35: where a person is in an app that keeps its page in its own state (the open rule, the room), brought back when the app is opened again. Use it as that state, called at the app's root, with the id of the source inside the value. A link that opens the app ends it, so a choice that must survive one belongs in `useKitStorage`. A value that looks like a credential is not remembered. An app with a `NavigationContainer` needs none of it. Absent on an older viewer: decide once at module level with `typeof kit.useKitPlace === 'function'`. */
export declare const useKitPlace: ((name: string) => KitPlace) | undefined

// --- host API 37: gestures and drawing for controls an app draws itself --------------------------
// An app may also `import { Svg, Path } from 'react-native-svg'`: by name, and from the root only.

export interface KitValueDragOptions {
  /** `null` = unknown: nothing is shown for it and no step can be taken from it. */
  readonly value: number | null
  readonly min: number
  readonly max: number
  /** The values are counted from `min`, by finger and by a screen reader alike; `max` ends them. */
  readonly step: number
  /**
   * Default `x`, more to the right. `y`: more is up, for a tall slider. With `y` a scroll of the page that starts on the box
   * moves the value and sends it: leave room beside the box for the thumb that scrolls.
   */
  readonly axis?: 'x' | 'y'
  /**
   * Where a drag begins. `value` (the default): at the value there is, so a finger put down anywhere on a tile makes no jump;
   * an unknown value cannot be dragged. `finger`: at the place that is touched, also for an unknown value; everything inside
   * must then have `pointerEvents: 'none'`, or the place is measured in the wrong box.
   */
  readonly start?: 'value' | 'finger'
  /** Points at each end that are not part of the way, such as half a thumb. Default 0. */
  readonly inset?: number
  /** What it sets, and the value in words, for a screen reader. */
  readonly label: string
  readonly valueText: string
  /**
   * Nothing on the box does anything, by finger, screen reader or key: no drag, no step, no `onActivate`, and a `Pressable`
   * inside is not pressed. It is said to be disabled. What must still work goes beside the box.
   */
  readonly disabled?: boolean
  /** Each new value under the finger; `null` when the drag is over, sent or not. */
  readonly onPreview?: (value: number | null) => void
  /** Once, when the finger is let go, also at the value it had; and for each step of a screen reader or an arrow key. */
  readonly onCommit: (value: number) => void
  /** What a tap does, for who cannot tap: the double tap of a screen reader, Enter and Space. */
  readonly onActivate?: () => void
}
export interface KitValueDrag {
  /** The props of the box that is dragged: `<View {...drag.bind(style)}>`. It measures the box, so give it the size of the whole way. */
  readonly bind: (style?: StyleProp<ViewStyle>) => ViewProps
  /** The value under the finger, else the one that was given. */
  readonly shown: number | null
  /** `shown` as a part of the way, 0 to 1; `null` when unknown. */
  readonly fraction: number | null
  readonly dragging: boolean
  /** How long the box is along the axis, to place a thumb; 0 before it is measured. */
  readonly length: number
  /** Ends the gesture, begun or not: the old value is back and nothing is sent. Call it when a long press opened something. */
  readonly cancel: () => void
}
/**
 * Host API 37: a value that is dragged on a box the app draws, in a page that scrolls. A movement along the axis takes the
 * finger and cancels the press of a `Pressable` inside; one across it scrolls. The page stands still during a drag (inside
 * `KitScreenScroll` or `SheetModal`). A second finger, the app leaving the screen, or a live update that replaces the view
 * under the finger ends the drag with nothing sent. The box is one adjustable element for a screen reader. After a release
 * `shown` is `value` again: keep the sent value until the hub answers. Absent on an older viewer: decide once at module level with `typeof kit.useKitValueDrag === 'function'`.
 */
export declare const useKitValueDrag: ((options: KitValueDragOptions) => KitValueDrag) | undefined

export type ClimateDialValue =
  | { readonly kind: 'target'; readonly target: number }
  | { readonly kind: 'band'; readonly low: number; readonly high: number }
export interface ClimateDialProps {
  /** What it sets, for a screen reader; `null` when steps beside it do the same and the dial says nothing. A dial with a band is only read out: give each end its own steps. */
  readonly label: string | null
  readonly valueText: string
  /** `null` = the device names no range: the track alone. The values are counted from `min`, by `step`. */
  readonly range: { readonly min: number; readonly max: number; readonly step: number } | null
  /** The temperature of the room; `null` = unknown. */
  readonly current: number | null
  /** What it moves towards; `null` = none, or unknown. Not read when there is a band. */
  readonly target: number | null
  readonly band?: { readonly low: number; readonly high: number } | null
  /** `works`: the stretch from the room to the target is filled. `waits`: it is an outline. `ring`: a thin line, for a mode that moves towards no temperature. `off`: the grey track. */
  readonly activity: 'works' | 'waits' | 'ring' | 'off'
  /** A colour of the theme for the stretch, the one of the mode. */
  readonly color: string
  /** The colour the dial is drawn on, seen inside an outline: the one of your tile, on which the grey track stays visible. Default the page's `background`. */
  readonly background?: string
  /** Handles are drawn and can be moved. Default false. */
  readonly movable?: boolean
  readonly onPreview?: (value: ClimateDialValue | null) => void
  /** Once, when the handle is let go. */
  readonly onCommit?: (value: ClimateDialValue) => void
  /** The width; default 220. The height is about 0.85 of it. */
  readonly size?: number
  /** Drawn in the middle; takes no touch. */
  readonly children?: ReactNode
  readonly testID?: string
}
/** Host API 37: the round control of a thermostat, the one of the viewer's device page. Only a finger put down on a handle moves it. Absent on an older viewer: `typeof kit.ClimateDial === 'function'`. */
export declare const ClimateDial: ((props: ClimateDialProps) => ReactElement) | undefined

// --- host API 37: live devices and the hub link ---------------------------------------------------

/**
 * Host API 37: calls `changed` with the ids of `ids` that changed, the events of about 300 ms in one call. When events
 * were missed (background and back, the link lost and regained, mounted before the hub answered) it is called once with
 * all of them. A new array or function subscribes nothing again. Events may be dropped: keep your interval, longer.
 * Absent on an older viewer: decide once at module level with `typeof kit.useKitDeviceChanges === 'function'`.
 */
export declare const useKitDeviceChanges: ((ids: readonly number[], changed: (ids: readonly number[]) => void) => void) | undefined

/** `offline` is a link that stayed lost for about 3 seconds; until then it is `connecting`. */
export type KitHubConnectionStatus = 'connected' | 'connecting' | 'offline'

export interface KitHubConnection {
  readonly status: KitHubConnectionStatus
  /** Epoch ms. Connected: since when. Otherwise: when the app noticed the hub was gone (which may be later than when it went), or began to dial it. */
  readonly since: number
}

/** Host API 37: whether the hub is there, and since when. Absent on an older viewer: `typeof kit.useKitHubConnection === 'function'`. */
export declare const useKitHubConnection: (() => KitHubConnection) | undefined

// --- host API 37: the picture of a camera tile ---------------------------------------------------

/** `never` is a still; `request` is live while `playing`; `auto` is live by itself, except a camera on battery. */
export type KitCameraLive = 'never' | 'request' | 'auto'

export type KitCameraPictureState = 'still' | 'starting' | 'live' | 'asleep' | 'offline' | 'unavailable'

export interface KitCameraPictureStatus {
  readonly state: KitCameraPictureState
  /** When the still was taken, epoch ms; `null` when the hub did not say or there is none. */
  readonly stillAt: number | null
}

export interface KitCameraPictureProps {
  readonly deviceId: number
  readonly live: KitCameraLive
  /** The person asked to see it live. Only their tap may set it: it wakes a camera on battery. */
  readonly playing?: boolean
  /**
   * `false` when the ask ends without the person: off screen, app in the background, page left, failure, another
   * `deviceId`, the tile removed, or a later tap took its place. `playing` counts again after it has been `false`.
   * `playing` turned on in the same update as `deviceId` is the new camera's and plays.
   */
  readonly onPlayingChange?: (playing: boolean) => void
  /** `cover` when absent. */
  readonly fit?: 'cover' | 'contain'
  readonly accessibilityLabel: string
  readonly onStatusChange?: (status: KitCameraPictureStatus) => void
}

/**
 * Host API 37: the picture of a camera tile. It fills its box, is muted, has no controls and takes no touch: the tile
 * owns them. The stream is closed whenever the picture is not looked at. Absent on an older viewer:
 * `typeof kit.KitCameraPicture === 'function'`.
 */
export declare const KitCameraPicture: ((props: KitCameraPictureProps) => ReactElement) | undefined

/** Host API 37: how many pictures stream at once; the others stay stills until a place is free. */
export declare const KIT_MAX_LIVE_PICTURES: number | undefined

// --- host API 37: the TV remote of a device ------------------------------------------------------

/**
 * `loading`: the hub has not answered. `ready`: the keys are drawn. `no-remote`: it answered, the device is no remote.
 * `no-layout`: a remote with nothing to draw. `unavailable`: not for this person, also one who may see but not act. `failed`: the read failed.
 */
export type KitRemotePadStatus = 'loading' | 'ready' | 'no-remote' | 'no-layout' | 'unavailable' | 'failed'

export interface KitRemotePadProps {
  readonly deviceId: number
  /** The widest the pad grows, pt; 320 when absent. */
  readonly maxWidth?: number
  /** Told at the start and on every change, to size or replace the pad. */
  readonly onStatusChange?: (status: KitRemotePadStatus) => void
}

/**
 * Host API 37: the device's saved remote layout, with hold to repeat, the source picker and the failure text. It brings
 * no sheet, title or scroll: the app places it. A held key stops when the hub is lost, the app is not looked at, the
 * pad is unmounted or `deviceId` changes. Absent on an older viewer: `typeof kit.KitRemotePad === 'function'`.
 */
export declare const KitRemotePad: ((props: KitRemotePadProps) => ReactElement) | undefined

// --- host API 40: tiles a person arranges (planning#1695) ----------------------------------------

/** A box of the grid, in points from its top left corner. */
export interface KitEditGridBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}
export interface KitEditGridItem extends KitEditGridBox {
  readonly id: string
  /** What the tile is, for a screen reader. */
  readonly label: string
  /** False: it has one size, and no corner to stretch. */
  readonly resizable?: boolean
}
/** How far the finger went since it took the tile, in points. */
export interface KitEditGridOffset {
  readonly dx: number
  readonly dy: number
}
/** One whole step asked without a drag: -1, 0 or 1 on each axis; a negative `resize` is smaller. */
export interface KitEditGridStep {
  readonly kind: 'move' | 'resize'
  readonly dx: number
  readonly dy: number
}
export interface KitEditGridProps {
  readonly height: number
  readonly items: readonly KitEditGridItem[]
  readonly selectedId: string | null
  readonly onSelect: (id: string) => void
  /** Each move of a carry or a stretch, and `null` when it is over, released or not. */
  readonly onHover?: (id: string, kind: KitEditGridStep['kind'], offset: KitEditGridOffset | null) => void
  readonly onDrop: (id: string, offset: KitEditGridOffset) => void
  readonly onResize: (id: string, offset: KitEditGridOffset) => void
  /** A screen reader's action, or an arrow key (with Shift it stretches). */
  readonly onStep: (id: string, step: KitEditGridStep) => void
  /** Where a release would put what is held. */
  readonly ghost?: KitEditGridBox | null
  readonly renderItem: (id: string) => ReactNode
  readonly testID?: string
}
/**
 * Host API 40: tiles a person arranges. It holds the gesture only (a carry after a held press, a stretch from the corner of
 * the chosen tile) and says how far the finger went; the app decides where that lands and hands back new boxes. While it is
 * drawn no tile acts: a tap chooses, and what `renderItem` draws takes no touch. Absent on an older viewer.
 */
export declare const KitEditGrid: ((props: KitEditGridProps) => ReactElement) | undefined
/** Host API 40: ms a press is held before it carries a tile. Absent on an older viewer. */
export declare const KIT_EDIT_GRID_HOLD_MS: number | undefined
