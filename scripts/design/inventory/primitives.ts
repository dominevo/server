/** Which components of the library mean what. A name missing here is read like any other component. */

/** Opens something over the page: the start of a dialog of its own. */
export const DIALOG_TAGS: ReadonlySet<string> = new Set([
  'Dialog',
  'BottomSheet',
  'AnchoredSheet',
  'MobileDrawer',
])

/** Holds the title of the dialog around it. */
export const DIALOG_TITLE_TAGS: ReadonlySet<string> = new Set([
  'DialogTitle',
  'SheetTitle',
  'h2',
  'h3',
])

/** Asks before it acts: whatever its attributes call is destructive. */
export const CONFIRM_TAGS: ReadonlySet<string> = new Set([
  'ConfirmActionButton',
  'ConfirmActionDialog',
])
/** `const ask = useConfirm()`: a function that calls `ask(…)` is destructive. */
export const CONFIRM_HOOKS: ReadonlySet<string> = new Set(['useConfirm', 'useConfirmIfAvailable'])
/** Its argument holds the question and the action. */
export const CONFIRM_CALLS: ReadonlySet<string> = new Set(['useDestructiveAction'])
/** `table.destructive(row, { action })`, `{ danger, confirm: { action } }`. */
export const CONFIRM_MEMBERS: ReadonlySet<string> = new Set(['destructive', 'confirm'])

/** A strip of tabs, and the attribute its tabs are in. */
export const TAB_STRIPS: Readonly<Record<string, string>> = {
  AdminTabs: 'tabs',
  AdminTabStrip: 'tabs',
  AdminSectionedPage: 'sections',
  SectionedPage: 'sections',
  SegmentedTabs: 'tabs',
  PageTabs: 'tabs',
}

/** Draws a form out of a schema that something else wrote. */
export const SCHEMA_FORM_TAG = 'ConfigFormBuilder'

/** Tables of widgets: each widget is read on its own, not on every page that can show all of them. */
export const READ_APART: ReadonlySet<string> = new Set(['CORE_WIDGETS', 'HOST_WIDGETS'])
/** Holds the pages, which are read one by one. */
export const ROUTES_TAG = 'Routes'

/** Around a page in the routes: what it asks of the person or the server. */
export const GUARD_TAGS: ReadonlySet<string> = new Set(['ProtectedRoute', 'PageRequiresCapability'])

export type LiveType =
  | 'table'
  | 'chart'
  | 'video'
  | 'log'
  | 'map'
  | 'terminal'
  | 'drawing'
  | 'pictures'
  | 'embedded page'

const LIVE_NAMES: readonly (readonly [RegExp, LiveType])[] = [
  [/^(table|DataTable|InstancesTable)$/, 'table'],
  [/(Chart|Sparkline|Waveform|StateTimeline)$/, 'chart'],
  [/^video$|(Player|LiveView)$/, 'video'],
  [/(LogStream|EventStream|ValuesStream|ResponseLog)$/, 'log'],
  [/^(ShareMap|MapView|LocationMap|GeoPointPicker|MapContainer)$/, 'map'],
  [/^(ReplTerminal|TerminalPanel)$/, 'terminal'],
  [/^canvas$|^(ReactFlow|DeviceMesh|MeshGraph)$|Canvas$/, 'drawing'],
  [/^(MediaGrid)$/, 'pictures'],
  [/^iframe$/, 'embedded page'],
]

export const LIVE_WORDS: Readonly<Record<LiveType, string>> = {
  table: 'Read a table',
  chart: 'Read a chart',
  video: 'Watch video',
  log: 'Follow lines as they come in',
  map: 'Look at a map',
  terminal: 'Type in a terminal',
  drawing: 'Look at a drawing and work on it',
  pictures: 'Look through pictures',
  'embedded page': 'Use another page inside this one',
}

export const liveTypeOf = (tag: string): LiveType | null =>
  LIVE_NAMES.find(([names]) => names.test(tag))?.[1] ?? null

const FIELD =
  /^(input|select|textarea)$|(Input|Select|Switch|Checkbox|Radio|Slider|Textarea|Picker|Selector|Field|ToggleRow|SettingRow|SelectRow|StepperRow|SegmentedControl|SegmentedChoice|ViewSwitch|Dropdown|LabeledControl|Labelled|ToggleChipRow)$/

/** Something a person fills in, or the row that names it. */
export const isFieldTag = (tag: string): boolean => FIELD.test(tag)

/** A titled piece of a page. */
export const isSectionTag = (tag: string): boolean =>
  /(Section|SectionCard|CollapsibleCard)$/.test(tag)
export const isHeadingTag = (tag: string): boolean => /^h[1-4]$|CardTitle$/.test(tag)

/** Pressing it is what these attributes are for. */
export const PRESS =
  /^on(Click|Select|Press|Confirm|Submit|Save|Delete|Remove|CheckedChange|ValueChange|Change|Action)$/
export const isPress = (attribute: string): boolean => PRESS.test(attribute)

/** Where the text of a control is, first to last. */
export const LABEL_ATTRIBUTES = ['label', 'title', 'aria-label', 'placeholder', 'tooltip'] as const

/** The words of a button that the component draws itself. */
export const BUTTON_LABELS = ['addLabel', 'newLabel', 'createLabel', 'saveLabel'] as const

/** Asked by the interface for itself, to know what to draw: nothing a person sees. */
export const SILENT_READS: ReadonlySet<string> = new Set([
  'capabilities.getCapability',
  'capabilities.listCapabilities',
])

export interface PartSpec {
  readonly name: string
  readonly can: string
}

/**
 * Components that many pages show: each is described once, with the pages that have it, and what is in
 * it is not said again on every page.
 */
const PARTS: Readonly<Record<string, PartSpec>> = {
  [SCHEMA_FORM_TAG]: {
    name: 'Settings form drawn from a schema',
    can: 'Fill in settings an addon or the server describes, with every type of field they can ask for',
  },
  ConfigImageFieldView: { name: 'Picture field', can: 'Choose, upload, cut and remove a picture' },
  ConfigImageFieldControl: {
    name: 'Picture field',
    can: 'Choose, upload, cut and remove a picture',
  },
  ConfigDiscoveredSelectControl: {
    name: 'Choice among things found',
    can: 'Choose one of the things the system finds at that moment',
  },
  DeviceValuePicker: {
    name: 'Picker of devices and their values',
    can: 'Search devices and choose one, one of its values, its events or its actions',
  },
  SourceSelector: {
    name: 'Picker of sources',
    can: 'Choose the devices, values or actions something is made from',
  },
  DeviceTemplateField: {
    name: 'Text with values of devices in it',
    can: 'Write a text or a formula that reads devices, and see its result',
  },
  AlertBell: {
    name: 'Alerts and notifications',
    can: 'Read, mark as read and dismiss what the server reports',
  },
  GlobalSearch: {
    name: 'Search of everything',
    can: 'Search devices, pages, automations and scripts, and go there',
  },
  LogStream: { name: 'Log', can: 'Follow, filter, search and export the log lines' },
  EventStream: { name: 'Stream of events', can: 'Follow and filter the events as they happen' },
  StateValuesStream: { name: 'Values as they change', can: 'Follow the values of a device' },
  StreamPanel: { name: 'Camera player', can: 'Watch a camera and work its player' },
  CameraStreamPlayer: { name: 'Video of a camera', can: 'Watch a camera, live' },
  DeviceHistoryView: { name: 'History of a device', can: 'Read charts of what a device recorded' },
  SceneMonitorEditor: {
    name: 'Scene monitor',
    can: 'Teach what a camera must recognise in its view',
  },
  InstancesTable: {
    name: 'Table of configured services',
    can: 'Add, change, test, enable and remove the configured items of a type of service',
  },
  NodeAddonsSettingsPanel: {
    name: 'Settings of addons on a node',
    can: 'Read and change the settings each addon has on a node',
  },
  DeviceAggregateSection: {
    name: 'Settings of a device, from its addons',
    can: 'Read and change what each addon offers for one device',
  },
}

/** `ConnectedLightCard`: the controls of one type of device. */
const DEVICE_CARD = /^Connected([A-Z]\w*)Cards?$/

/** What a component is, when it is a part that many pages have. */
export function partOf(tag: string): PartSpec | null {
  if (Object.hasOwn(PARTS, tag)) return PARTS[tag] ?? null
  const type = DEVICE_CARD.exec(tag)?.[1]
    ?.replaceAll(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
  if (type === undefined) return null
  return { name: `Controls: ${type}`, can: `See and use a device, as a card of type "${type}"` }
}
