export { matchesCategorySelection } from '../lib/event-category-selection'
export type {
  SelectorDateLabels,
  SelectorDateProps,
  SelectorGroup,
  SelectorInlineListProps,
  SelectorLabels,
  SelectorListProps,
  SelectorOption,
  SelectorProps,
  SelectorRow,
  SelectorSurfaceProps,
  SelectorTrigger,
} from '../selector/index.js'
// --- Selector (the one value picker: single, multi, menu, date; sheet on compact, popover on regular) ---
export {
  buildSelectorRows,
  DEFAULT_SELECTOR_DATE_LABELS,
  DEFAULT_SELECTOR_LABELS,
  formatDateInputValue,
  formatDateTimeInputValue,
  parseDateInputValue,
  parseDateTimeInputValue,
  Selector,
  SelectorDate,
  SelectorInlineList,
  SelectorList,
  SelectorSurface,
} from '../selector/index.js'
export {
  type AcceleratorIdentity,
  acceleratorLabel,
  acceleratorShortLabel,
} from './accelerator-label'
export type {
  AdaptiveHintsReport,
  AdaptiveOfferPhase,
  ApplyDownlinkProbe,
  DownlinkProbeAnswer,
} from './adaptive-downlink'
export * from './add-many-dialog/index.js'
// --- Addon page ---
export type { AddonPageProps } from './addon-page-props'
export { AddonScopedSettingsForm } from './addon-scoped-settings-form'
export type { AgentStepEditorProps } from './agent-step-editor'
export {
  AgentStepEditor,
  RootSuppliedModelNote,
  settingsModelIdFor,
  stepLocalFields,
} from './agent-step-editor'
export * from './angle-range-arc'
export * from './app-shell'
export type {
  AudioClassification,
  AudioClassificationListProps,
} from './audio-classification-list'
export { AudioClassificationList } from './audio-classification-list'
export type { AudioLevelWaveformProps } from './audio-level-waveform'
export { AudioLevelWaveform } from './audio-level-waveform'
export type { AudioWaveformProps } from './audio-waveform'
// --- Audio components ---
export { AudioWaveform } from './audio-waveform'
export type { BatteryBadgeProps, BatteryStatusLike } from './battery-badge'
export { BatteryBadge } from './battery-badge'
export type { BatteryDetailRow } from './battery-details'
export { batteryDetailRows } from './battery-details'
export { BatteryDetails } from './battery-details-list'
export {
  BATTERY_BADGE_LOW_KEY,
  BATTERY_BADGE_NORMAL_KEY,
  BINARY_BATTERY_LOW_BELOW,
  binaryBatteryIsLow,
} from './binary-battery'
export * from './breadcrumb'
export type {
  CameraStreamPlayerProps,
  ClientOfferResult,
  ClientStreamHints,
  PlayerConnectionState,
  PlayerWebrtcTarget,
  SessionSignalingState,
  SignalingResult,
} from './camera-stream-player'
// --- Camera stream player ---
export { CameraStreamPlayer } from './camera-stream-player'
export { AutotrackSection } from './cap-settings/AutotrackSection'
export {
  CameraGridLayoutEditor,
  type CameraGridLayoutEditorProps,
} from './cap-settings/CameraGridLayoutEditor'
// CapSettingsComponentProps is a plain interface — safe to import from the barrel
// type-only (no module code executes for type-only imports).
export type { CapSettingsComponentProps } from './cap-settings/index'
// MaskShapeItem / MaskShapeCanvasProps are pure interfaces — safe type-only.
export type {
  MaskShapeCanvasProps,
  MaskShapeItem,
} from './cap-settings/MaskShapeCanvas'
// Cap-settings components — resolved by componentId via admin-ui UI_COMPONENTS.
// NOTE: MotionZonesSettings, PrivacyMaskSettings and MaskShapeCanvas are
// intentionally NOT imported here — they pull in react-konva / konva at
// module-evaluation time, adding ~300 KB to the first-paint bundle.
// They are exported lazily from `@dominevo/ui-library`'s root index
// (ui-library/src/index.ts).
//
// Each non-konva widget is imported from its OWN file (not from the
// `./cap-settings` barrel) to avoid bundlers evaluating the entire barrel
// and dragging in the konva modules transitively — without `sideEffects:false`
// in package.json, barrel files are treated as side-effectful and all
// re-exported modules are evaluated regardless of named-import tree-shaking.
export { NavigationPanel } from './cap-settings/NavigationPanel'
export { PowerMeterLine } from './cap-settings/PowerMeterLine'
export { PtzPanel } from './cap-settings/PtzPanel'
export { RecordingPanel } from './cap-settings/RecordingPanel'
export { RecordingTimeline } from './cap-settings/RecordingTimeline'
export type { DayWindow, DensityPoint } from './cap-settings/recording-timeline-model'
export {
  SourceCropCanvas,
  type SourceCropCanvasProps,
  type SourceCropDrag,
} from './cap-settings/SourceCropCanvas'
export type { SceneCaptureVariant } from './cap-settings/scene-monitor-copy'
// The scene copy builders are pure functions over `SceneMonitor` — no React, no
// konva — so the /scenes table can share the exact sentences the editor shows.
// Two implementations of "what does this scene say" is how the table and the
// card end up disagreeing in front of the operator.
export {
  badgeFor,
  coverageLine,
  humanDuration,
  ROI_AREA_WARN_FRACTION,
  roiTooLarge,
  SCENE_CAPTURE_VARIANTS,
  statusLine,
  variantLabel,
} from './cap-settings/scene-monitor-copy'
// --- Charts (uPlot; D899) ---
export * from './charts/index.js'
export { ClipPanel, type ClipPanelProps } from './clips/ClipPanel'
export {
  type ClipLaneClips,
  ClipSourceLanes,
  type ClipSourceLanesProps,
  useClipLaneClips,
} from './clips/ClipSourceLanes'
export {
  type ClipProviderOption,
  clipAtInstant,
  clipProviderOptions,
  defaultClipProvider,
} from './clips/clip-source-options'
export * from './code-block'
export * from './columns-shell/index.js'
export { CommandSlider, type CommandSliderProps } from './command-slider'
export * from './condition-kind-picker/index.js'
export { ConfigColorFieldControl, normalizeHexColor } from './config-color-field'
export {
  type DiscoveredOption,
  type DiscoveredOptionsState,
  pickedValues,
  useDiscoveredOptions,
} from './config-discovered-select-field'
export { FormFieldError, type FormFieldErrorProps } from './config-field-error'
export type { ConfigFormBuilderProps, FieldActionFn, TranslationFn } from './config-form-builder'
// --- Config Form Builder (ConfigUISchema renderer) ---
export { ConfigFormBuilder, resolveLabel } from './config-form-builder'
export type { ConfigFormFieldProps, ProbeState } from './config-form-field'
export {
  ConfigFormField,
  isFieldVisible,
  NodeMultiSelectField,
  NodeSelectField,
  WEB_FIELD_WIDGETS,
  type WebFieldWidget,
  type WebWidgetMap,
} from './config-form-field'
export {
  ConfigImageFieldControl,
  ConfigImageFieldView,
  type ConfigImageFieldViewProps,
  type ImageFieldPort,
  type ImageRefusal,
  type ImageResult,
  type StageResult,
} from './config-image-field'
export {
  isKeychainFieldValue,
  SECRET_MASK_PLACEHOLDER,
  SECRET_REVEAL_MS,
  type SecretEntry,
  SecretFieldControl,
  type SecretFieldProps,
  type SecretRevealFn,
  SecretRevealProvider,
  secretSubmitValue,
} from './config-secret-field'
export type {
  ConfirmActionButtonProps,
  ConfirmActionDialogProps,
} from './confirm-action-button'
export { ConfirmActionButton, ConfirmActionDialog } from './confirm-action-button'
export * from './confirm-dialog'
export { ConfirmDialogProvider, useConfirm } from './confirm-dialog'
export type {
  ConsumableLevel,
  ConsumableLevelBadgeProps,
  ConsumableLevelFieldView,
} from './consumable-level-badge'
export {
  CONSUMABLE_LOW_PERCENT,
  ConsumableLevelBadge,
  consumableItemLevel,
  consumableLevelBarClass,
  consumableLevelLabel,
  consumableLevelVariant,
  isConsumableLevelField,
  parseConsumableLevel,
} from './consumable-level-badge'
export type { CopyButtonProps } from './copy-button'
export { CopyButton } from './copy-button'
export { DeviceRunsPanel, type DeviceRunsPanelProps } from './DeviceRunsPanel'
export * from './data-records'
export type { DataColumn, DataTableProps, DataTableRowApi, RowDestructiveSpec } from './data-table'
export * from './data-table'
export { DataTable } from './data-table'
export type {
  DataTableFacet,
  DataTableFacetGroup,
  DataTableFacetGroupConfig,
  DataTableFilterConfig,
  DataTableFilterState,
} from './data-table-filter'
export {
  dataTableFacetGroups,
  dataTableFacets,
  EMPTY_DATA_TABLE_FILTER,
  filterDataTableRows,
  isDataTableFilterActive,
  toggleDataTableFacet,
  toggleDataTableGroupFacet,
} from './data-table-filter'
export type {
  DataTableFilterBarGroup,
  DataTableFilterBarLabels,
  DataTableFilterBarProps,
} from './data-table-filter-bar'
export { CHIP_OFF, CHIP_ON, DataTableFilterBar } from './data-table-filter-bar'
export type { DataTablePagerProps } from './data-table-pager'
export { DataTablePager } from './data-table-pager'
export type { DataTablePage, DataTablePaginationLabels } from './data-table-pagination'
export { DEFAULT_PAGINATION_LABELS, paginateRows } from './data-table-pagination'
export type { DataTableSelection } from './data-table-selection'
export type { Detection, DetectionCanvasProps } from './detection-canvas'
export { DetectionCanvas } from './detection-canvas'
// --- Detection / Inference components ---
export { CLASS_COLORS, DEFAULT_COLOR, getClassColor } from './detection-colors'
export type { DetectionOverlayProps } from './detection-overlay'
// --- Detection overlay ---
export { DetectionOverlay } from './detection-overlay'
export type { DetectionResultTreeProps } from './detection-result-tree'
export { DetectionResultTree } from './detection-result-tree'
export type { DevShellProps } from './dev-shell'
export { DevShell, useDevShell } from './dev-shell'
export type {
  ActivityTabId,
  DeviceActivityPanelProps,
} from './device-activity-panel'
export { DeviceActivityPanel } from './device-activity-panel'
export * from './device-card'
export * from './device-controls'
export type {
  DeviceExportInstancePanelProps,
  DeviceExportPanelProps,
} from './device-export-panel'
// --- Device export (generic `device-export` cap surface) ---
export {
  DEVICE_EXPORT_PAGE_SIZE_KEY,
  DeviceExportInstancePanel,
  DeviceExportPanel,
  DeviceExportSetup,
} from './device-export-panel'
export * from './device-grid'
// --- Device history views (D850, D896) ---
export * from './device-history/index.js'
export * from './device-item'
export * from './device-location-dialog'
export * from './device-mesh/index.js'
export * from './device-meta'
export * from './device-name'
export * from './device-owner'
// --- Device picker (shared with admin-ui + addon MFEs; D636) ---
export * from './device-picker/index.js'
export type {
  DeviceSelectCandidate,
  SuggestedPartition,
  SuggestionFleetDevice,
} from './device-select-filter'
export {
  deviceMatchesFilter,
  deviceOptionLabel,
  devicesToOptions,
  filterDeviceOptions,
  partitionSuggested,
  sameLocationSuggestions,
  selectedDeviceOptions,
} from './device-select-filter'
export type {
  DeviceStepMatrixHandle,
  DeviceStepMatrixProps,
} from './device-step-matrix'
export { DeviceStepMatrix, nextGridPosition } from './device-step-matrix'
export * from './device-summary-card'
export type { DeviceBatchToolbarProps } from './device-table/batch-toolbar'
export { DeviceBatchToolbar } from './device-table/batch-toolbar'
export type {
  DeviceFleetTableProps,
  DeviceListBatchActions,
  DeviceListIntegrationIconResolver,
  DeviceListIntegrationOption,
} from './device-table/device-fleet-table'
export { DeviceFleetTable } from './device-table/device-fleet-table'
export type {
  DeviceIntegrationLink,
  DeviceIntegrationRef,
  DeviceIntegrationResolution,
  DeviceIntegrationResolver,
} from './device-table/device-integration'
export {
  deviceIntegrationResolver,
  resolveDeviceIntegration,
} from './device-table/device-integration'
export type {
  DeviceTableColumnSpec,
  DeviceTableFilterProp,
  DeviceTableProps,
  DeviceTableSelectionProp,
  DeviceTableTreeApi,
} from './device-table/device-table'
// DeviceTable — the one list of registry devices (planning#874): shared cells,
// Type -> Role -> Integration filters, selection over the filtered rows, and
// one navigation path (`devicePath`).
export { DeviceTable } from './device-table/device-table'
export type {
  DeviceTableColumnId,
  DeviceTableIntegration,
  DeviceTableRow,
} from './device-table/device-table-cells'
export {
  DEFAULT_DEVICE_TABLE_COLUMNS,
  DeviceNameCell,
  deviceRowStatus,
} from './device-table/device-table-cells'
export {
  deselectFiltered,
  filteredSelectionState,
  selectFiltered,
} from './device-table/device-table-selection'
export type { TableContext } from './device-table/fleet-columns'
export { COLUMN_BREAKPOINT_CLASS } from './device-table/fleet-columns'
// DeviceBatchActionsBar is an internal detail of DeviceFleetTable (rendered only
// by its batchActions path) — intentionally NOT re-exported from the public barrel.
export { countableDevices } from './device-table/group'
export { hardwareLabel, metadataEntries, metadataString } from './device-table/hardware'
export * from './device-template-field/index.js'
export { DeviceUseSummary, type DeviceUseSummaryProps } from './device-use-summary'
export * from './device-value-field/index.js'
export * from './device-value-picker/index.js'
export {
  DisplayPaletteProvider,
  type DisplayPaletteProviderProps,
  type DisplayPaletteView,
  useClassPainter,
  useDisplayPaletteView,
} from './display-palette-context'
export type { DoorbellRecentPanelProps } from './doorbell-recent-panel'
export { DoorbellRecentPanel } from './doorbell-recent-panel'
export * from './duration-input/index.js'
export * from './empty-state'
export * from './error-box'
export type { EventCategoryPickerProps } from './event-category-picker'
export { EventCategoryPicker } from './event-category-picker'
export * from './event-field/index.js'
export type { EventKindGlyphProps } from './event-kind-visuals'
export {
  EVENT_KIND_ICONS,
  EventKindGlyph,
  eventKindLabel,
  resolveEventKindIcon,
} from './event-kind-visuals'
export type {
  EventStreamEntry,
  EventStreamProps,
  FloatingEventStreamProps,
} from './event-stream'
export { DEFAULT_EVENT_CATEGORIES, EventStream, FloatingEventStream } from './event-stream'
export * from './expression-input/index.js'
// --- Extensions panel (D648 slots; `slots` filter for the Customize tab, D676) ---
export {
  ExtensionsPanel,
  type ExtensionsPanelProps,
} from './extensions/ExtensionsPanel.js'
export * from './filter-bar'
export * from './form-field'
export * from './form-save-bar'
export { fuzzyMatch, normalizeForSearch } from './fuzzy-match'
export type { GroupedModelSelectorProps } from './grouped-model-selector'
export { GroupedModelSelector } from './grouped-model-selector'
export * from './grouped-tile-picker'
export * from './hero-model'
export * from './hero-scene'
export type { HoverZoomImageProps } from './hover-zoom-image'
export { HoverZoomImage } from './hover-zoom-image'
export { IconAction, type IconActionProps } from './icon-action'
export * from './icon-glyphs'
export * from './icon-picker'
export { ImageCropDialog, type ImageCropDialogProps } from './image-crop-dialog'
export type { ImageSelectorProps, ReferenceImage } from './image-selector'
export { ImageSelector } from './image-selector'
export type {
  InferenceAgentOption,
  InferenceBackendOption,
  InferenceConfigSelectorProps,
  InferenceModelOption,
} from './inference-config-selector'
export { InferenceConfigSelector } from './inference-config-selector'
export * from './item-form-dialog'
export type { KebabMenuItem, KebabMenuProps } from './kebab-menu'
export { KebabMenu } from './kebab-menu'
export * from './key-value-list'
export type { LogExportDialogProps, LogExportFetch } from './log-export-dialog'
export { LogExportDialog } from './log-export-dialog'
export type { FloatingLogStreamProps, LogStreamProps } from './log-stream'
export { FloatingLogStream, LogStream } from './log-stream'
export type { LogColumnConfig, LogColumnId } from './log-stream-columns'
export type { LoginFormProps } from './login-form'
// --- Auth / Dev ---
export { LoginForm } from './login-form'
export { LookPresetPicker, type LookPresetPickerProps } from './look-preset-picker'
export * from './media-grid'
export * from './missing-device/index.js'
export type { ModelOption } from './model-picker'
export { ModelPicker } from './model-picker'
export type { MountAddonPageOptions } from './mount-addon-page'
export { mountAddonPage } from './mount-addon-page'
export type { MultiSelectDropdownProps, MultiSelectOption } from './multi-select'
export { MultiSelectDropdown } from './multi-select'
export type {
  NetworkLinkBadgeProps,
  NetworkLinkStatusLike,
} from './network-link-badge'
export { NetworkLinkBadge } from './network-link-badge'
export type { NodeColorId } from './node-color'
export {
  assignNodeColorId,
  NODE_COLOR_IDS,
  nodeColorClass,
  nodeSoftBgClass,
  nodeTextColorClass,
} from './node-color'
export type { AgentSettingsColorRow } from './node-color-map'
export { buildColorByNodeId, colorIdForNode } from './node-color-map'
export type { NodePickerProps } from './node-picker'
export { NodePicker } from './node-picker'
export type {
  NotificationTargetOption,
  NotificationTargetSelectFieldProps,
  NotificationTargetsFieldProps,
} from './notification-targets-field'
export {
  ConfigNotificationTargetMultiSelectFieldView,
  ConfigNotificationTargetSelectFieldView,
  NotificationTargetSelectField,
  NotificationTargetsField,
} from './notification-targets-field'
export * from './one-item-picker/index.js'
// --- Option select (dropdown + pills; single/multi) ---
export type {
  OptionSelectMultiProps,
  OptionSelectOption,
  OptionSelectProps,
  OptionSelectSingleProps,
} from './option-select/index.js'
export {
  catalogHasDraft,
  draftFromQuery,
  filterOptions as filterOptionSelectOptions,
  OPTION_SELECT_SEARCH_MIN_OPTIONS,
  OptionSelect,
  partitionSelected as partitionOptionSelectSelected,
  resolveSearchable as resolveOptionSelectSearchable,
  shouldShowAddNewFooter,
  shouldShowUseQueryRow,
} from './option-select/index.js'
export type { PageAction, PageActionConfirm, PageActionsProps } from './page-actions'
export { PageActions } from './page-actions'
export * from './page-header'
export * from './page-shell'
export { PageSizeSelect, type PageSizeSelectProps, pageSizeLabel } from './page-size-select'
export { computePageButtons, type PageButton, Pagination, type PaginationProps } from './pagination'
export { PathBrowserView, type PathBrowserViewProps } from './path-browser-view'
// --- WebRTC diagnostics (Administration → Network → Diagnostics) ---
export { buildPeerConnectionConfig } from './peer-connection-config'
export type { PhaseIconProps } from './phase-icon'
export { PhaseIcon } from './phase-icon'
export type { PipelineBuilderProps } from './pipeline-builder'
export { PipelineBuilder } from './pipeline-builder'
export type {
  AgentColumn,
  AgentColumnGroup,
  AgentColumnIdentity,
  CellState,
  MatrixSelectedCell,
} from './pipeline-matrix-shared'
export {
  agentColumnKey,
  groupAgentColumns,
  shouldUseSingleNode,
} from './pipeline-matrix-shared'
export type { PipelineRuntimeOption } from './pipeline-runtime-selector'
export { PipelineRuntimeSelector } from './pipeline-runtime-selector'
export type {
  PipelineStepDisplayConfig,
  PipelineStepProps,
} from './pipeline-step'
// --- Pipeline components ---
export { ConfigSchemaField, PipelineStep } from './pipeline-step'
export * from './placeholder-field/index.js'
export * from './provider-badge'
export type {
  AddProviderEntryCreateInput,
  AddProviderEntryDialogProps,
  ProviderEntryPill,
  ProviderEntryPillsProps,
  ProviderEntryStatus,
  ProviderEntryTypeOption,
} from './provider-entries'
export { AddProviderEntryDialog, ProviderEntryPills } from './provider-entries'
export type { PTZOverlayProps } from './ptz-overlay'
export { PTZOverlay } from './ptz-overlay'
export type { QrCodeProps } from './qr-code'
export { QrCode } from './qr-code'
export * from './quantity-value-input/index.js'
export type { ReconnectAction, ReconnectPolicy } from './reconnect-schedule'
export { nextReconnectAction, RECONNECT_POLICY } from './reconnect-schedule'
export * from './record-entries'
export * from './remote'
export * from './reorder-list/index.js'
export type {
  EffectiveStepModelInput,
  StepModelCatalog,
  StepModelFormatBuilds,
} from './resolve-step-default-model'
export {
  resolveEffectiveDefaultModel,
  resolveEffectiveStepModel,
  resolveStepDefaultModel,
  stepHasModelForFormat,
  stepModelOptions,
} from './resolve-step-default-model'
export type { ResponseLogProps } from './response-log'
// --- Debug components ---
export { ResponseLog } from './response-log'
export type { PipelineRoleId, RoleNodePillProps } from './role-node-pill'
export { RoleNodePill } from './role-node-pill'
export type { RootModelInfo } from './root-model-source'
export {
  RootModelSourceControl,
  rootSourceState,
  withUseRootModel,
} from './root-model-source'
export type {
  RunningBadgeProps,
  RunningStatusLineProps,
} from './running-badge'
export { RunningBadge, RunningStatusLine } from './running-badge'
export type {
  RunningDuration,
  RunningStatusKey,
  RunningStatusParts,
} from './running-status'
export { runningDurationSince, runningStatusParts } from './running-status'
export type { ScopeAccess } from './scope-picker'
// Scope picker (auth) — used by Users / ApiKeys admin pages.
export { ScopePicker, validateScopes } from './scope-picker'
export * from './scope-selector/index.js'
export * from './section-card'
export * from './section-toolbar'
export * from './sectioned-page'
// --- Selection shells (D1138) ---
export * from './selection-shell/index.js'
export type { SettingRowElements, SettingRowProps, SettingRowsProps } from './setting-row'
export { SettingRow, SettingRows } from './setting-row'
export * from './share-dialog'
export type {
  SnapshotButtonProps,
  SnapshotButtonTrpc,
} from './snapshot-button'
export { SnapshotButton } from './snapshot-button'
export type { SortHeaderButtonProps } from './sort-header-button'
export { SortHeaderButton } from './sort-header-button'
export * from './stable-tab-panel'
export * from './stat-card'
export type { StateValuesStreamProps } from './state-values-stream'
export { StateValuesStream } from './state-values-stream'
export * from './status-badge'
// The step matrix's settings panel and its parts (D757).
export * from './step-inspector'
export type { StepTimingsProps } from './step-timings'
export { StepTimings } from './step-timings'
export type { StepTreeNode } from './step-tree'
export { buildStepTreeFromSchema } from './step-tree'
export * from './storage-records'
export type { StreamBrokerSelectorProps } from './stream-broker-selector'
// --- Stream broker selector (per-device "preferred stream" picker) ---
export { StreamBrokerSelector } from './stream-broker-selector'
export type { StreamDebugOverlayProps } from './stream-debug/stream-debug-overlay'
// --- Stream-debug overlay (the `showStats` surface) ---
export { StreamDebugOverlay } from './stream-debug/stream-debug-overlay'
export type {
  DeriveWebrtcDebugStatsInput,
  FreezeVerdict,
  FreezeVerdictKind,
  ResolutionMark,
  StreamDebugSample,
  WebrtcDebugStats,
  WebrtcDebugWindow,
} from './stream-debug/webrtc-debug-stats'
export {
  deriveWebrtcDebugStats,
  freezeVerdict,
} from './stream-debug/webrtc-debug-stats'
export type {
  StreamChoice,
  StreamPanelProps,
  StreamStats,
} from './stream-panel'
// --- Stream panel (unified viewer) ---
export { StreamPanel } from './stream-panel'
export type {
  AriaSortValue,
  TableSortDirection,
  TableSortState,
  TableSortValue,
} from './table-sort'
export {
  ariaSortForColumn,
  nextSortDirection,
  nextTableSort,
  sortRowsByColumn,
} from './table-sort'
export * from './tags/index.js'
export * from './time-window-input/index.js'
export {
  clampMinute,
  MINUTES_PER_DAY,
  minuteFromPointer,
  snapMinute,
  type TimelineBand,
  type TimelineMarker,
  TimelineSlider,
  type TimelineSliderProps,
  type TimelineTone,
} from './timeline-slider'
export type {
  Timezone,
  TimezoneDstRule,
  TimezoneSelectorProps,
  Weekday,
} from './timezone-selector'
export { findTimezone, TIMEZONES, TimezoneSelector } from './timezone-selector'
export type { LocalToast } from './toast-container'
export { pushToast, subscribeToasts, ToastContainer, useToast } from './toast-container'
export { type ToggleChip, ToggleChipRow, type ToggleChipRowProps } from './toggle-chip-row'
export {
  RetrainReviewBadge,
  type RetrainReviewBadgeKind,
  type RetrainReviewBadgeLook,
  type RetrainReviewBadgeProps,
  retrainReviewBadgeLook,
} from './training/retrain-review-badge'
export {
  clusterRootModelIds,
  defaultSelectClusterRoots,
  mapRootDetectorPlacements,
  ROOT_DETECTOR_STEP_ID,
  type RootDetectorDeviceInput,
  type RootDetectorNodeInput,
} from './training/root-detector-placements'
export {
  SendFrameToTrainingButton,
  type SendFrameToTrainingButtonProps,
} from './training/send-frame-to-training'
export {
  defaultSingleClusterRoot,
  TrainingBaseModelPicker,
  type TrainingBaseModelPickerProps,
  type TrainingBaseModelPlacement,
  type TrainingBaseModelRow,
} from './training/TrainingBaseModelPicker'
export {
  TrainingCollectionPicker,
  type TrainingCollectionPickerProps,
} from './training/training-collection-picker'
export {
  type TrainingFrameRefusal,
  trainingRefusalText,
} from './training/training-refusal-text'
export * from './unit-picker/index.js'
export type {
  DataTableFilter,
  DataTableFilterGroupView,
} from './use-data-table-filter'
export { useDataTableFilter } from './use-data-table-filter'
export * from './use-item-form-url'
export { ValueBar, type ValueBarProps } from './value-bar'
export * from './version-badge'
export {
  ViewSwitch,
  type ViewSwitchOption,
  type ViewSwitchProps,
} from './view-switch'
export type { EndpointTestCardProps } from './webrtc-diagnostics/EndpointTestCard'
export {
  EndpointResultsCard,
  EndpointTestCard,
  NatResultCard,
} from './webrtc-diagnostics/EndpointTestCard'
export type {
  EndpointTestRow,
  IceServerEntry,
  NatCheckResult,
} from './webrtc-diagnostics/endpoint-test'
export type { HubSessionTestCardProps } from './webrtc-diagnostics/HubSessionTestCard'
export {
  HUB_SESSION_RUN_MS,
  HubSessionTestCard,
  pinnedStreamChoices,
} from './webrtc-diagnostics/HubSessionTestCard'
export type {
  HubCandidateSummary,
  HubReachabilityFlag,
  ParsedIceCandidate,
} from './webrtc-diagnostics/ice-candidates'
export {
  classifyAddressScope,
  parseIceCandidate,
  summarizeHubCandidates,
} from './webrtc-diagnostics/ice-candidates'
export type { NatMappingVerdict } from './webrtc-diagnostics/nat-mapping'
export { compareSrflxMappings } from './webrtc-diagnostics/nat-mapping'
export { RunReport } from './webrtc-diagnostics/RunReport'
export type {
  HubSessionRunReport,
  SessionRunEvent,
  SessionRunState,
} from './webrtc-diagnostics/session-run'
export {
  emptySessionRun,
  finalizeSessionRun,
  reduceSessionRun,
} from './webrtc-diagnostics/session-run'
export type {
  DiagnosticIcePolicy,
  SessionVerdict,
  SessionVerdictLayer,
} from './webrtc-diagnostics/session-verdict'
export { classifySessionVerdict } from './webrtc-diagnostics/session-verdict'
export * from './widget-panel.js'
export type { WidgetSlotProblem, WidgetSlotProps } from './widget-slot'
export { WidgetSlot } from './widget-slot'
export {
  type DeviceZonesPresence,
  useDeviceZonesPresence,
  ZonesReadOnlyLayer,
  type ZonesReadOnlyLayerProps,
} from './zones-layer/ZonesReadOnlyLayer'
export {
  capZoneToCanvas,
  DEFAULT_ZONE_COLOR,
  ZONE_SHAPE_KINDS,
  type Zone as CanvasZone,
  type ZoneKind as CanvasZoneKind,
  zoneToItem,
} from './zones-layer/zone-items'
