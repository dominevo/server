/**
 * `@dominevo/viewer-kit` v2 (host API 2), resolved at runtime from the viewer shell's module registry.
 * Types only; nothing of it is bundled into the plugin. The slice the Zigbee2MQTT app uses.
 *
 * Source of truth: the viewer's `docs/plugin-host-api.md` and `src/plugins/viewer-kit.ts` (another
 * repository). Adding an export here is the review point for "does the host kit really have it".
 */
declare module '@dominevo/viewer-kit' {
  import type { ReactElement, ReactNode } from 'react'
  import type { ViewStyle } from 'react-native'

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

  /** The one hub call this app makes: a custom action of an addon (`addons.custom`), admin-gated server side. */
  export interface CapClient {
    readonly mutate: (
      cap: 'addons',
      method: 'custom',
      input: Readonly<Record<string, unknown>>,
    ) => Promise<unknown>
  }
  export function useCapClient(): CapClient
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

  export interface PickerSheetProps {
    readonly title: string
    readonly subtitle?: string
    readonly onClose: () => void
    /** The header's buttons: the caller decides (close, done). */
    readonly headerRight: ReactNode
    readonly children: ReactNode
    readonly testID?: string
  }
  export function PickerSheet(props: PickerSheetProps): ReactElement

  /** A glyph name of the viewer's icon catalog (search, settings, filter, refresh, heart, star, plus, pencil, share, download, trash, info, check, close, more); an unknown name draws a neutral glyph. */
  export type KitIconName = string
  export interface KitHeaderAction {
    readonly id: string
    readonly icon: KitIconName
    readonly label: string
    readonly onPress: () => void
    readonly badge?: boolean
  }
  export interface KitToolbarProps {
    readonly title?: string
    /** A quieter line under the title. */
    readonly subtitle?: string
    /** Back within the app; absent = no Back (a section root). */
    readonly onBack?: () => void
    readonly actions?: readonly KitHeaderAction[]
  }
  /**
   * The section toolbar at the top of the plugin's content: Back, the section's title (and a
   * quieter line), the section's actions. The shell bar above it is constant and names the app.
   */
  export function ScreenToolbar(props: KitToolbarProps): ReactElement
  /** The viewer's language setting; re-renders on change. */
  export function useKitLanguage(): { readonly preference: string; readonly resolved: string }

  /** `(path) => absolute URL` on the connected hub; an absolute URL passes through. */
  export function useHubUrl(): (path: string) => string
  /** `(url) => headers` for an image source: the hub credential the platform needs for that URL, else `undefined`. */
  export function useAuthHeaders(): (url: string) => Record<string, string> | undefined

  export interface KitTableSort {
    readonly columnKey: string
    readonly dir: 'asc' | 'desc'
  }
  export interface KitTableFilterOption {
    readonly value: string
    readonly count: number
    readonly selected: boolean
  }
  export interface KitTableFilter {
    readonly id: string
    readonly label: string
    readonly options: readonly KitTableFilterOption[]
  }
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
  export interface DataListProps<Row> {
    readonly table: KitTableController<Row>
    readonly sortColumns: readonly KitTableSortColumn[]
    readonly renderRow: (row: Row) => ReactElement
    readonly keyExtractor: (row: Row) => string
    readonly searchPlaceholder?: string
    readonly optionLabel?: (filterId: string, value: string) => string | undefined
    readonly emptyText?: string
    readonly testID?: string
  }
  /** Added to host API 2 without a bump: an older app build lacks it, so the plugin guards `typeof DataList`. */
  export function DataList<Row>(props: DataListProps<Row>): ReactElement
  export type DataListStatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'
  export interface DataListThumbnail {
    readonly uri?: string
    readonly headers?: Record<string, string>
    readonly glyph?: string
  }
  export interface DataListRowProps {
    readonly title: string
    readonly subtitle?: string
    readonly thumbnail?: DataListThumbnail
    readonly values?: readonly string[]
    readonly trailing?: ReactNode
    readonly status?: DataListStatusTone
    readonly statusGlyph?: string
    readonly statusLabel?: string
    readonly onPress?: () => void
    readonly testID?: string
  }
  export function DataListRow(props: DataListRowProps): ReactElement

  export interface DeviceControlsProps {
    readonly deviceId: number
  }
  /** Added to host API 2 without a bump (planning#949): an older app build lacks it, so the plugin guards `typeof DeviceControls`. */
  export function DeviceControls(props: DeviceControlsProps): ReactElement
  export interface DeviceEventsProps {
    readonly deviceId: number
    /** Defaults to 20, at most 100. */
    readonly limit?: number
  }
  /** As `DeviceControls`: guarded by the plugin. */
  export function DeviceEvents(props: DeviceEventsProps): ReactElement

  export interface SectionProps {
    readonly title?: string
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

  export type KitLogFn = (scope: string, message: string, data?: unknown) => void
  export const logger: Readonly<Record<'debug' | 'info' | 'warn' | 'error', KitLogFn>>

  /** Props of a plugin's root component. */
  export interface PluginRootProps {
    readonly appId: string
    readonly initialPath: string
  }
}
