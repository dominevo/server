/**
 * `@dominevo/viewer-kit` v1 (host API 1): the viewer's design kit and hub client, resolved at runtime
 * from the shell's module registry. Types only; nothing of it is bundled into the plugin.
 */
declare module '@dominevo/viewer-kit' {
  import type { ReactElement, ReactNode } from 'react'

  export interface KitTheme {
    readonly colors: Readonly<Record<string, string>>
    readonly spacing: Readonly<Record<string, number>>
    readonly radius: Readonly<Record<string, number>>
    readonly isDark: boolean
  }
  export function useKitTheme(): KitTheme

  export interface CapQueryOptions {
    readonly enabled?: boolean
    readonly staleTime?: number
  }
  export interface CapQueryResult<TData> {
    readonly data: TData | undefined
    readonly isLoading: boolean
    readonly isError: boolean
    readonly error: Error | null
    readonly refetch: () => Promise<unknown>
  }
  export function useCapQuery<TData, TInput = unknown>(
    cap: string,
    method: string,
    input: TInput,
    opts?: CapQueryOptions,
  ): CapQueryResult<TData>

  export interface CapMutationResult<TData, TInput> {
    readonly mutate: (input: TInput) => void
    readonly mutateAsync: (input: TInput) => Promise<TData>
    readonly isPending: boolean
  }
  export function useCapMutation<TData, TInput = unknown>(
    cap: string,
    method: string,
  ): CapMutationResult<TData, TInput>

  /** Absolute hub URL of a hub-relative path. */
  export function useHubUrl(): (path: string) => string
  /** Headers the hub data plane expects (`Authorization`); empty when the surface is authenticated another way. */
  export function useAuthHeaders(): (url: string) => Readonly<Record<string, string>> | undefined

  export interface IconProps {
    readonly name: string
    readonly size?: number
    readonly color?: string
  }
  export function Icon(props: IconProps): ReactElement
  export interface EmptyStateProps {
    readonly title: string
    readonly message?: string
    readonly icon?: string
  }
  export function EmptyState(props: EmptyStateProps): ReactElement
  export interface SkeletonBoxProps {
    readonly width?: number | string
    readonly height?: number | string
    readonly radius?: number
  }
  export function SkeletonBox(props: SkeletonBoxProps): ReactElement
  export interface ScreenHeaderProps {
    readonly title: string
    readonly onBack?: () => void
    readonly right?: ReactNode
  }
  export function ScreenHeader(props: ScreenHeaderProps): ReactElement
  export function useT(): (key: string, fallback: string) => string

  /** Props of a plugin's root component. */
  export interface PluginRootProps {
    readonly appId: string
    readonly initialPath: string
  }
}
