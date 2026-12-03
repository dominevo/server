/**
 * `@dominevo/viewer-kit` v1 (host API 1), resolved at runtime from the viewer shell's module registry.
 * Types only; nothing of it is bundled into the plugin.
 *
 * Source of truth: the viewer's `docs/plugin-host-api.md` and `src/plugins/viewer-kit.ts` (another
 * repository). `__tests__/viewer-kit-contract.spec.ts` pins the exported names to the doc's list.
 */
declare module '@dominevo/viewer-kit' {
  import type { ReactElement, ReactNode } from 'react'
  import type { ViewStyle } from 'react-native'
  import type { mediaLibraryCapability } from '@dominevo/types'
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

  export interface ScreenHeaderProps {
    readonly title?: string
    readonly subtitle?: string
    readonly left?: ReactNode
    readonly right?: ReactNode
    readonly onBack?: () => void
    readonly bordered?: boolean
    readonly inset?: boolean
    readonly menu?: boolean
  }
  export function ScreenHeader(props: ScreenHeaderProps): ReactElement

  /**
   * Optional (viewer 0.1.37+; absent on older hosts): answers the shell strip's Back. Return `true`
   * when the plugin went back inside itself, `false` to let the host leave the app.
   */
  export const useHostBack: ((handler: () => boolean) => void) | undefined

  export function useT(): (key: string, fallback: string) => string

  export type KitLogFn = (scope: string, message: string, data?: unknown) => void
  export const logger: Readonly<Record<'debug' | 'info' | 'warn' | 'error', KitLogFn>>

  /** Props of a plugin's root component. */
  export interface PluginRootProps {
    readonly appId: string
    readonly initialPath: string
  }
}
