/**
 * `@dominevo/viewer-kit` v4 (host API 4), resolved at runtime from the viewer shell's module registry.
 * Types only; nothing of it is bundled into the plugin. The slice the Notifications app uses.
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

  /** The routers this app reaches: the addon custom-action bridge, the session, the notifier instances. */
  export type NcCapName =
    | 'addons'
    | 'auth'
    | 'deviceManager'
    | 'integrationInstances'
    | 'zones'
    | 'faceGallery'
    | 'notificationOutput'
  /** The cap client: answers are `unknown`, validated by the caller with the cap's own schemas. */
  export interface CapClient {
    readonly query: (
      cap: NcCapName,
      method: string,
      input?: Readonly<Record<string, unknown>>,
    ) => Promise<unknown>
    readonly mutate: (
      cap: NcCapName,
      method: string,
      input?: Readonly<Record<string, unknown>>,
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
    /** API 4: with any `overflow` action the toolbar draws at most two actions (`plus` last), the rest behind `⋯`. */
    readonly overflow?: boolean
  }
  export interface ScreenToolbarProps {
    readonly title?: string
    readonly subtitle?: string
    readonly onBack?: () => void
    readonly actions?: readonly KitHeaderAction[]
  }
  /** The section toolbar at the top of the plugin's content (API 3). */
  export function ScreenToolbar(props: ScreenToolbarProps): ReactElement

  /** For a pushed screen: hides the section selector while mounted (API 4). */
  export function useAppSectionsHidden(hidden: boolean): void
  /** Answers the shell's Back while mounted: `true` = went back inside the plugin, `false` = leave the app. */
  export function useHostBack(handler: () => boolean): void

  export interface KitAppSection {
    readonly id: string
    /** Already translated. */
    readonly label: string
    /** A glyph name of the viewer's icon catalog; required. */
    readonly icon: KitIconName
    readonly badge?: boolean | number
    readonly render: () => ReactElement
  }
  export interface KitAppSettings {
    readonly schema?: {
      readonly addonId: string
      readonly cap: string
      readonly sectionIds?: readonly string[]
    }
    readonly render?: () => ReactElement
  }
  export interface AppSectionsProps {
    /** 1..4, order = bar order. */
    readonly sections: readonly KitAppSection[]
    readonly initial?: string
    readonly settings?: KitAppSettings
    readonly onChange?: (id: string) => void
    /** Where the active section is kept between mounts; default `app`. */
    readonly stateKey?: string
  }
  /** The section selector of an addon app (API 4): bottom bar under 720 px, side list above. */
  export function AppSections(props: AppSectionsProps): ReactElement
  export type KitTableSort = { readonly columnKey: string; readonly dir: 'asc' | 'desc' }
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
  export interface KitColumn<Row> {
    readonly id: string
    readonly label: string
    readonly mobile: 'primary' | 'keep' | 'detail' | 'sheet' | 'hidden'
    readonly width?: number | 'flex'
    readonly align?: 'start' | 'end'
    readonly headerIcon?: KitIconName
    readonly value?: (row: Row) => unknown
    readonly text?: (row: Row) => string | null
    readonly cell?: (row: Row) => ReactElement
  }
  export interface DataListProps<Row> {
    readonly table: KitTableController<Row>
    readonly sortColumns: readonly KitTableSortColumn[]
    readonly renderRow: (row: Row, fold: { readonly detail: string }) => ReactElement
    readonly keyExtractor: (row: Row) => string
    readonly searchPlaceholder?: string
    readonly optionLabel?: (filterId: string, value: string) => string | undefined
    readonly emptyText?: string
    readonly testID?: string
    readonly mode?: 'auto' | 'rows' | 'columns'
    readonly columns?: readonly KitColumn<Row>[]
    readonly state?: 'loading' | 'error' | 'ready'
    readonly error?: { readonly message: string; readonly onRetry?: () => void }
    readonly empty?: {
      readonly icon: KitIconName
      readonly title: string
      readonly body?: string
      readonly action?: { readonly label: string; readonly onPress: () => void }
    }
    readonly defaultOrder?: (row: Row) => string
    readonly onRowPress?: (row: Row) => void
  }
  /** Host API 4: header row, modes, states. */
  export function DataList<Row>(props: DataListProps<Row>): ReactElement
  export type DataListStatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'
  export interface DataListRowProps {
    readonly title: string
    readonly subtitle?: string
    readonly thumbnail?: { readonly glyph?: string; readonly uri?: string }
    readonly status?: DataListStatusTone
    readonly onPress?: () => void
    readonly testID?: string
    readonly titleLines?: 1 | 2
    readonly control?: {
      readonly kind: 'switch'
      readonly value: boolean
      readonly label: string
      readonly disabled?: boolean
      readonly onChange: (next: boolean) => void
    }
    readonly badges?: readonly {
      readonly label: string
      readonly tone?: DataListStatusTone
      readonly icon?: KitIconName
      readonly muted?: boolean
    }[]
    readonly menu?: readonly {
      readonly id: string
      readonly label: string
      readonly icon?: KitIconName
      readonly destructive?: boolean
      readonly onPress: () => void
    }[]
    readonly dimmed?: boolean
  }
  export function DataListRow(props: DataListRowProps): ReactElement

  /** The viewer's language setting; re-renders on change. */
  export function useKitLanguage(): { readonly preference: string; readonly resolved: string }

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
