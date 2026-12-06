/**
 * `@dominevo/viewer-kit` v2 (host API 2), resolved at runtime from the viewer shell's module registry.
 * Types only; nothing of it is bundled into the plugin.
 *
 * Source of truth: the viewer's `docs/plugin-host-api.md` and `src/plugins/viewer-kit.ts` (another
 * repository), agreed in the #908 kit-2 contract. Every v2 export is additive over v1.
 */
declare module '@dominevo/viewer-kit' {
  import type { ReactElement, ReactNode } from 'react'
  import type { StyleProp, ViewStyle } from 'react-native'
  import type { addonsCapability, mediaLibraryCapability } from '@dominevo/types'
  import type { z } from 'zod'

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
    readonly primaryFill: string
    readonly primaryOn: string
    readonly neutralFill: string
    readonly neutralOn: string
    readonly live: string
    readonly favourite: string
    readonly onPicture: string
    readonly onMedia: string
    readonly mediaBlack: string
    readonly presence: string
    readonly presenceOff: string
    readonly stationary: string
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
    readonly mode: 'dark' | 'light'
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
      readonly pill: 999
    }
    readonly typography: {
      readonly size: { readonly xs: 11; readonly sm: 12; readonly md: 14; readonly lg: 16 }
      readonly weight: { readonly regular: '500'; readonly medium: '600'; readonly bold: '700' }
    }
  }
  export function useKitTheme(): KitTheme

  export interface CapQueryOpts {
    readonly enabled?: boolean
    readonly staleTimeMs?: number
    readonly refetchIntervalMs?: number
    /** Gives up on the call after this long (a hub that never answers must not hold a page). */
    readonly deadlineMs?: number
    /** Keeps the previous answer on screen while the next input loads. */
    readonly keepPrevious?: boolean
  }
  /** The slice of react-query's `UseQueryResult` a plugin reads. `data` is `null` when the hub has no such cap or method. */
  export interface CapQueryResult<TData = unknown> {
    readonly data: TData | null | undefined
    readonly isLoading: boolean
    readonly isError: boolean
    readonly error: Error | null
    readonly refetch: () => Promise<unknown>
  }

  /**
   * The caps this plugin calls, keyed by their tRPC ROUTER KEY (the kit indexes the hub client by the
   * string it is given, so `media-library` is "No procedure found"; `mediaLibrary` is the router).
   * Types only: the generated cap definition types the method names, inputs and outputs.
   */
  export interface PluginCaps {
    readonly mediaLibrary: typeof mediaLibraryCapability
    /** Only its `custom` dispatcher: the admin-only item-block actions ride it. */
    readonly addons: typeof addonsCapability
  }
  type PluginMethod<
    K extends keyof PluginCaps,
    M extends keyof PluginCaps[K]['methods'],
  > = PluginCaps[K]['methods'][M]
  export type CapQueryInput<K extends keyof PluginCaps, M extends keyof PluginCaps[K]['methods']> =
    PluginMethod<K, M> extends { readonly input: infer I extends z.ZodType } ? z.input<I> : never
  export type CapQueryOutput<K extends keyof PluginCaps, M extends keyof PluginCaps[K]['methods']> =
    PluginMethod<K, M> extends { readonly output: infer O extends z.ZodType } ? z.output<O> : never

  export function useCapQuery<
    K extends keyof PluginCaps,
    M extends keyof PluginCaps[K]['methods'] & string,
  >(
    cap: K,
    method: M,
    input: CapQueryInput<K, M>,
    opts?: CapQueryOpts,
  ): CapQueryResult<CapQueryOutput<K, M>>

  /** The cap client for fan-out reads (`useQueries`) and writers; answers are `unknown`, validated by the caller. */
  export interface CapClient {
    readonly query: (
      cap: keyof PluginCaps,
      method: string,
      input: Readonly<Record<string, unknown>>,
      opts?: { readonly deadlineMs?: number },
    ) => Promise<unknown>
    readonly mutate: (
      cap: keyof PluginCaps,
      method: string,
      input: Readonly<Record<string, unknown>>,
    ) => Promise<unknown>
  }
  export function useCapClient(): CapClient

  export interface CapMutationResult {
    readonly mutate: (input: Readonly<Record<string, unknown>>) => void
    readonly mutateAsync: (input: Readonly<Record<string, unknown>>) => Promise<unknown>
    readonly isPending: boolean
  }
  export function useCapMutation(cap: string, method: string): CapMutationResult

  /** Absolute URL on the connected hub; an absolute URL passes through. */
  export function useHubUrl(): (path: string) => string
  /** For an Image or Video `source.headers`: the hub credential the platform needs for that URL, else `undefined`. */
  export function useAuthHeaders(): (url: string) => Readonly<Record<string, string>> | undefined

  export interface IconProps {
    readonly name: string
    readonly size?: number
    readonly color?: string
  }
  export function Icon(props: IconProps): ReactElement

  export interface Haptics {
    readonly tap: () => void
    readonly action: () => void
    readonly detent: () => void
    readonly result: (success: boolean) => void
  }
  export const haptics: Haptics

  export interface KitEmptyStateProps {
    readonly title: string
    readonly body?: string
    readonly icon?: string
    readonly action?: { readonly label: string; readonly onPress: () => void }
    readonly tone?: 'neutral' | 'danger'
  }
  export function EmptyState(props: KitEmptyStateProps): ReactElement

  export interface SkeletonBoxProps {
    readonly style?: ViewStyle
  }
  export function SkeletonBox(props: SkeletonBoxProps): ReactElement

  /** The viewer's own props; a plugin passes what the viewer's component takes. */
  export type ViewerOwnProps = Readonly<Record<string, unknown>>
  export function SheetModal(props: ViewerOwnProps): ReactElement
  export function SheetHeader(props: ViewerOwnProps): ReactElement
  export function PickerSheet(props: ViewerOwnProps): ReactElement

  export interface KitMenuRowProps {
    readonly label: string
    readonly onPress: () => void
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
  export function MenuRow(props: KitMenuRowProps): ReactElement

  export interface ConfirmOptions {
    readonly title: string
    readonly message?: string
    readonly confirmLabel?: string
    readonly cancelLabel?: string
    readonly destructive?: boolean
  }
  export function useConfirm(): (options: ConfirmOptions) => Promise<boolean>

  export interface NoticeOptions {
    readonly title: string
    readonly message?: string
    /** Defaults to the host's OK. */
    readonly dismissLabel?: string
  }
  /** A one-button notice; nothing waits on its answer. */
  export function useNotice(): (options: NoticeOptions) => void

  export interface ScreenHeaderProps {
    readonly title?: string
    readonly subtitle?: string
    /** Not typed here: the host's `actions` take icon COMPONENTS a plugin cannot make; a plugin declares its bar through `useKitShellHeader`. */
    readonly right?: ReactNode
    readonly onBack?: () => void
    readonly bordered?: boolean
  }
  export function ScreenHeader(props: ScreenHeaderProps): ReactElement

  /**
   * Answers the shell strip's Back (and the ‹ of an `inner` bar). Return `true` when the plugin went
   * back inside itself, `false` to let the host leave the app.
   */
  export function useHostBack(handler: () => boolean): void

  /** A glyph name of the viewer's icon catalog (search, settings, filter, refresh, heart, star, plus, pencil, share, download, trash, info, check, close, more); an unknown name draws a neutral glyph. */
  export type KitIconName = string
  export interface KitHeaderAction {
    readonly id: string
    readonly icon: KitIconName
    readonly label: string
    readonly onPress: () => void
    readonly badge?: boolean
  }
  export interface KitHeaderSpec {
    readonly title?: string
    readonly subtitle?: string
    readonly actions?: readonly KitHeaderAction[]
    /** A transparent bar floating over the content (hero pages). */
    readonly overlay?: boolean
    /** `root` = avatar + title + actions (section roots); `inner` (the default) = ‹ + title + actions. */
    readonly form?: 'root' | 'inner'
  }
  /** Declares the shell's top bar for the screen that calls it; `null` releases it. */
  export function useKitShellHeader(spec: KitHeaderSpec | null): void
  /** No shell bars or rail while `on`. */
  export function useKitShellImmersive(on: boolean): void
  /** The top inset the page must still spend itself (0 when the bar spent it). */
  export function useKitShellTopInset(): number

  /** The viewer's language setting; re-renders on change. */
  export function useKitLanguage(): { readonly preference: string; readonly resolved: string }

  /** The hub origin for media bytes (the viewer races its candidate origins). */
  export function useKitMediaOrigin(): {
    readonly origin: string | null
    readonly ready: boolean
    /** The elected origin failed a media request: the host falls back to the connected hub and re-elects later. */
    readonly reportFailure: () => void
  }

  export const kitOrientation: {
    readonly unlock: () => Promise<void>
    readonly lockPortrait: () => Promise<void>
  }

  export interface GlassSurfaceProps {
    readonly children?: ReactNode
    readonly style?: StyleProp<ViewStyle>
    readonly contentStyle?: StyleProp<ViewStyle>
    readonly variant?: 'floating' | 'bar'
    readonly radius?: number
    readonly tint?: string
    readonly fill?: boolean
    readonly interactive?: boolean
    readonly shadow?: boolean
    readonly testID?: string
  }
  export function GlassSurface(props: GlassSurfaceProps): ReactElement

  export interface SectionProps {
    readonly title?: string
    /** No card: the children sit as they are. Older hosts ignore it. */
    readonly bare?: boolean
    readonly children: ReactNode
    readonly testID?: string
  }
  export function Section(props: SectionProps): ReactElement

  export interface ToggleRowProps {
    readonly label: string
    readonly description?: string
    readonly value: boolean
    readonly onValueChange: (value: boolean) => void
    readonly last?: boolean
    readonly disabled?: boolean
  }
  export function ToggleRow(props: ToggleRowProps): ReactElement

  export interface SelectOption<T extends string | number> {
    readonly value: T
    readonly label: string
    readonly detail?: string
  }
  export interface SelectRowProps<T extends string | number> {
    readonly label: string
    readonly options: readonly SelectOption<T>[]
    readonly value: T
    readonly onChange: (value: T) => void
    readonly last?: boolean
  }
  export function SelectRow<T extends string | number>(props: SelectRowProps<T>): ReactElement

  /** True only when the hub's session role (`auth.me`) says the user is an administrator. Fail-closed. */
  export function useKitIsAdmin(): boolean

  export interface SettingsSchemaFormProps {
    readonly addonId: string
    readonly cap: string
    readonly scope?: 'cluster' | 'device-defaults' | 'node'
    readonly nodeId?: string
    readonly sectionIds?: readonly string[]
  }
  /** Renders an addon's own settings schema with one Save / Discard bar; secrets are write-only. */
  export function SettingsSchemaForm(props: SettingsSchemaFormProps): ReactElement

  export function useT(): (key: string, fallback: string) => string

  export type KitLogFn = (scope: string, message: string, data?: unknown) => void
  export const logger: Readonly<Record<'debug' | 'info' | 'warn' | 'error', KitLogFn>>

  /** Props of a plugin's root component. */
  export interface PluginRootProps {
    readonly appId: string
    readonly initialPath: string
  }
}
