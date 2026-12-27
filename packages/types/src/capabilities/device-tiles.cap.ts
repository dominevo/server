import { DeviceDetailSchema } from '../device/tile/detail-schema.js'
import { z } from 'zod'
import { IconKeySchema } from '../device/icon-catalog.js'
import { LocaleSchema } from '../i18n/locales.js'
import { ComputedToneSchema } from '../device-rule/computed-value.js'
import { DeviceValueOptionSchema } from './device-search.js'
import { ReadingQuantitySchema } from '../units/quantity.js'
import {
  SharedWidgetDesignSchema,
  WIDGET_SERIES_MAX_POINTS,
  WIDGET_VALUE_BATCH_MAX,
  WidgetNodeMetricSchema,
  WidgetPipelineMetricSchema,
  WidgetDesignSchema,
} from '../schemas/widget-design.js'
import {
  ClusterSummarySchema,
  DeviceAttentionFamilyIdSchema,
  DeviceAttentionSchema,
  RecordingSummarySchema,
  SYSTEM_WIDGET_ROWS_MAX,
  SystemSummarySchema,
} from '../schemas/system-widgets.js'
import {
  DeviceDesignLookSchema,
  DeviceTileSchema,
  TileRefSchema,
} from '../device/tile/tile-schema.js'
import {
  GridPresetDeleteResultSchema,
  GridPresetGetResultSchema,
  GridPresetIdSchema,
  GridPresetInputSchema,
  GridPresetListResultSchema,
  GridPresetSaveResultSchema,
} from '../device/tile/grid-preset.js'
import {
  TileChoiceOptionsSchema,
  TileChoicePatchSchema,
  TileChoiceSchema,
} from '../device/tile/tile-choice.js'
import { NonEmptyString, NonNegativeInt } from '../schema-parts.js'
import { WidgetCommandSchema, WidgetControlSchema } from '../device/tile/widget-control.js'
import { TileActionIdSchema, TileValueActionIdSchema } from '../device/tile/tile-vocabulary.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * `device-tiles` — the tile of a device or of an action a camera links, the one
 * wire shape every small surface draws: the notification's controls, the watch,
 * widgets, the lock screen (planning#1282). Provider: `$hub`, registered in
 * `server/backend/src/main.ts`.
 *
 * A tile is the hero model projected (`projectDeviceTile`): the hub never takes a
 * cap, a method or arguments from a client. `run` names the tile and one of its
 * actions; the hub rebuilds the model, checks the tile still offers the action
 * (`stale` otherwise), resolves the model's own call, checks the subject and
 * runs it. Every text on the wire is rendered in the caller's `locale`
 * (default `en`: the server holds no user language).
 *
 * Authority, per call: the ownership gate and `view` on the device for a person who
 * is not an admin; for a camera's linked tile also that THIS camera links it
 * (`not-linked`); a device credential on a guarded tile needs `unlocked: true`
 * (`phone-locked`). Every refusal is typed and logged with the device's `deviceId`.
 */

/** Why `run` did not run the action. `unavailable` is a failure to serve, never a no. */
export const TileRunRefusalSchema = z.enum([
  /** The target is not linked to this camera. */
  'not-linked',
  /** The subject may not see or run this. */
  'no-access',
  /** A device credential asked for a guarded tile without stating the phone was unlocked. */
  'phone-locked',
  /** The tile does not offer this action now: the client drew an old tile. */
  'stale',
  /** The value is outside what the control takes. */
  'invalid-value',
  /** The device or the action could not be read or run now. */
  'unavailable',
  /** An alarm mode with an activation schedule, outside it: nothing was armed (planning#1622). */
  'outside-schedule',
  /** The alarm changed while the arm was being prepared: nothing was armed. */
  'changed-meanwhile',
  /** The alarm was not armed: a device it watches is open. */
  'open-devices',
])
export type TileRunRefusal = z.infer<typeof TileRunRefusalSchema>

const DeviceIdSchema = NonNegativeInt

/**
 * A read that may answer "nothing changed": a client sends the `revision` it was last given as
 * `ifChangedSince` and is told `{ unchanged: true }` while it would be given the same answer.
 * The revision is a token over what the answer says: the ordered refs, the locale and every
 * field of each tile. A tile unlinked, hidden, lost to the caller, given another icon, or read
 * in another locale therefore changes it.
 */
export const TilesChangedSinceSchema = z.string().min(1).max(128).optional()

export const DeviceTilesResultSchema = z.discriminatedUnion('unchanged', [
  z.object({
    unchanged: z.literal(false),
    tiles: z.array(DeviceTileSchema),
    /** What the client sends back as `ifChangedSince`. Opaque. */
    revision: z.string(),
  }),
  z.object({ unchanged: z.literal(true) }),
])
export type DeviceTilesResult = z.infer<typeof DeviceTilesResultSchema>

/** One entry per requested device, in order; `null` = unknown, not visible, or unreadable. */
export const DeviceTilesBatchResultSchema = z.discriminatedUnion('unchanged', [
  z.object({
    unchanged: z.literal(false),
    tiles: z.array(DeviceTileSchema.nullable()),
    revision: z.string(),
  }),
  z.object({ unchanged: z.literal(true) }),
])
export type DeviceTilesBatchResult = z.infer<typeof DeviceTilesBatchResultSchema>

/** One device's whole hero; `detail` is `null` = unknown, not visible, or unreadable. */
export const DeviceDetailResultSchema = z.discriminatedUnion('unchanged', [
  z.object({
    unchanged: z.literal(false),
    detail: DeviceDetailSchema.nullable(),
    revision: z.string(),
  }),
  z.object({ unchanged: z.literal(true) }),
])
export type DeviceDetailResult = z.infer<typeof DeviceDetailResultSchema>

/** The most devices one `getDeviceDesigns` call answers. */
export const DEVICE_DESIGNS_BATCH_MAX = 32
/** The most devices one `getTiles` call answers. */
export const DEVICE_TILES_BATCH_MAX = 64

/**
 * One device's choice as the CALLER keeps it (planning#1543); the hub stores nothing. `deviceId` is
 * the id the call asks for (a container's own id, also when its tile is a child's), and the keys are
 * the ones `getOwnTileChoiceOptions` answers for that same id.
 */
export const OwnTileChoiceEntrySchema = z.object({
  deviceId: DeviceIdSchema,
  choice: TileChoiceSchema,
})
export type OwnTileChoiceEntry = z.infer<typeof OwnTileChoiceEntrySchema>

/** The caller's choices of one batch read: at most one per device; the same device twice is refused. */
const ownTileChoices = (max: number) =>
  z
    .array(OwnTileChoiceEntrySchema)
    .max(max)
    .refine((entries) => new Set(entries.map((e) => e.deviceId)).size === entries.length, {
      message: 'a device is listed twice in choices',
    })
    .optional()

/**
 * One device's design at every level (planning#1417): the design, and the commands and controls its
 * buttons bind (`commands.<id>`, `controls.<id>`). `designVersion` changes only when THIS device's
 * design changes (its structure, words or commands), never with its state: a client that holds the
 * version asks again with `known` and is answered `unchanged`.
 *
 * A design is STATE-FREE. The state a drawing needs comes from the reads the client already has:
 * `deviceTiles.getTiles` (`tile.stateText`, `tile.value`, `tile.icon`, `tile.primary`,
 * `tile.secondary.<type>.*`), `deviceTiles.readValues` (a reading by its source key). A widget refresh uses those two only,
 * so no design binds `detail.*`. A control names where its current value comes from (`valueBind` /
 * `selectedBind`); one with no such read carries none and is drawn as a placeholder; the primary button binds `tile.primary` because its action
 * flips with the state.
 */
export const DeviceDesignEntrySchema = z.discriminatedUnion('unchanged', [
  z.object({
    unchanged: z.literal(false),
    deviceId: DeviceIdSchema,
    designVersion: z.string().min(1).max(64),
    design: WidgetDesignSchema,
    commands: z.record(z.string(), WidgetCommandSchema),
    controls: z.record(z.string(), WidgetControlSchema),
    /** How a lit device is filled (planning#1422): absent on an entry from a hub that predates it. */
    look: DeviceDesignLookSchema.optional(),
  }),
  z.object({
    unchanged: z.literal(true),
    deviceId: DeviceIdSchema,
    designVersion: z.string().min(1).max(64),
  }),
])
export type DeviceDesignEntry = z.infer<typeof DeviceDesignEntrySchema>

/**
 * `designs` holds an entry per device the caller may see. `unavailable` names the devices that are
 * gone or not visible to the caller (the client drops them). `failed` names a device whose design
 * could not be read this time: an error, not gone, so the client keeps what it draws and retries.
 */
export const DeviceDesignsResultSchema = z.object({
  designs: z.array(DeviceDesignEntrySchema),
  unavailable: z.array(DeviceIdSchema),
  failed: z.array(DeviceIdSchema),
})
export type DeviceDesignsResult = z.infer<typeof DeviceDesignsResultSchema>

export const TileLocationSchema = z.object({
  /** The room id, else its name. */
  id: z.string(),
  name: z.string(),
  /** The operator's room icon (an icon-catalog key); `map-pin` when none was picked. */
  icon: IconKeySchema,
  deviceIds: z.array(DeviceIdSchema),
})
export type TileLocation = z.infer<typeof TileLocationSchema>

/**
 * A container (an appliance grouping climate + switch children) as the sections list it:
 * `devices` and a room's `deviceIds` carry the CONTAINER id, never its children.
 */
export const TileContainerSchema = z.object({
  id: DeviceIdSchema,
  /** The child the container stands for (`getTiles(id)` answers its tile); `null` = none resolvable. */
  primaryChildId: DeviceIdSchema.nullable(),
  /** The children the caller may see, folded into the container. */
  childIds: z.array(DeviceIdSchema),
})
export type TileContainer = z.infer<typeof TileContainerSchema>

/** The add-on some of the caller's devices come from (planning#1547). */
export const TileSourceSchema = z.object({
  /** The addon id: a key, never shown. */
  id: z.string(),
  /** The add-on's display name, from its manifest. */
  name: z.string(),
  deviceIds: z.array(DeviceIdSchema),
})
export type TileSource = z.infer<typeof TileSourceSchema>

/**
 * What a small surface lists: the caller's cameras, its other devices, and the rooms with
 * their devices. A container is listed in place of its children, which `containers` names.
 */
export const TileSectionsSchema = z.object({
  cameras: z.array(DeviceIdSchema),
  devices: z.array(DeviceIdSchema),
  locations: z.array(TileLocationSchema),
  containers: z.array(TileContainerSchema),
  /**
   * The add-ons the devices come from, by name (planning#1547): every device the caller may see,
   * containers and their children included, each in the one source that owns it (a merged device: the
   * owner of the merged device). A device whose add-on is not installed any more has no name to give
   * and is in none. ABSENT when the names could not be read, or on a hub that predates it.
   */
  sources: z.array(TileSourceSchema).optional(),
  /**
   * The rooms of the FOLDED children only (`containers[].childIds`), each under its OWN area, with the
   * ids and names `locations` uses. A child without an area is in none. Empty = none; absent = a hub
   * that predates it. `locations` never lists a child.
   */
  childLocations: z.array(TileLocationSchema).optional(),
})
export type TileSections = z.infer<typeof TileSectionsSchema>

export const TileRunResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    /** The tile after the command settled; `null` when it could not be read again. */
    tile: DeviceTileSchema.nullable(),
    /** A lock or cover still moving: the client reads the tile again shortly. */
    pending: z.boolean(),
  }),
  z.object({ status: z.literal('refused'), reason: TileRunRefusalSchema }),
])
export type TileRunResult = z.infer<typeof TileRunResultSchema>

/** One value a widget reads: a device, optionally one field (`cap` + `path`) of it. */
export const ReadValueItemSchema = z.object({
  /** Absent only for the cluster kinds (`node-metric`, `pipeline`). */
  deviceId: DeviceIdSchema.optional(),
  /** Which reader answers; absent = `device`. `node-metric` and `pipeline` are administrator-only. */
  source: z.enum(['device', 'node-metric', 'pipeline']).optional(),
  /** `node-metric`: the node asked about; absent = the whole cluster. */
  nodeId: z.string().min(1).optional(),
  /** `node-metric` / `pipeline`: the measurement. */
  metric: z.union([WidgetNodeMetricSchema, WidgetPipelineMetricSchema]).optional(),
  cap: DeviceValueOptionSchema.shape.cap.optional(),
  path: DeviceValueOptionSchema.shape.path.optional(),
  /** A device value: also answer the minimum and maximum it had today (`today` of the result). */
  today: z.boolean().optional(),
})
export type ReadValueItem = z.infer<typeof ReadValueItemSchema>

/** Why an item has no value. `null` + a reason, never `0` (D393). */
export const ReadValueReasonSchema = z.enum([
  /** Unknown to the hub or not visible to the caller: one answer, no oracle on which ids exist. */
  'not-visible',
  /** The device has no such cap, or the item names no cap / path. */
  'no-binding',
  /** The field holds no value now (absent, or not a number, text or flag). */
  'no-value',
  /** The read itself failed. */
  'read-failed',
])
export type ReadValueReason = z.infer<typeof ReadValueReasonSchema>

/** The least and the most a value was today, the value answered beside them included. */
export const ReadValueTodaySchema = z.object({
  /** In the base unit, like `value`. */
  min: z.number(),
  max: z.number(),
  /** The day they are of, `YYYY-MM-DD`, in `timeZone`. */
  date: z.string(),
  /** The hub's time zone (IANA): today starts at its midnight, wherever the person is. */
  timeZone: z.string(),
})
export type ReadValueToday = z.infer<typeof ReadValueTodaySchema>

export const ReadValueResultSchema = z.object({
  /** In the quantity's BASE unit; `null` = no value (see `reason`). */
  value: z.union([z.number(), z.string(), z.boolean()]).nullable(),
  quantity: ReadingQuantitySchema.nullable(),
  /** The unit (`''` = none) and precision (`null` = auto) to draw `value` in; `null` when unread. */
  display: z.object({ unit: z.string(), precision: z.number().int().nullable() }).nullable(),
  reason: ReadValueReasonSchema.optional(),
  /** Oldest first, base unit; ABSENT when unknown, never zero-filled. */
  series: z.array(z.number()).max(WIDGET_SERIES_MAX_POINTS).optional(),
  /**
   * Only for a number that was read and asked with `today`. `null` = the hub has no minimum and
   * maximum of today to tell, never 0: too few readings, or a history that failed or did not answer
   * in time. It does not say which, so `null` is "not known now", never "nothing was recorded".
   * ABSENT when it was not asked, when there is no value (see `reason`), and on a hub that predates it.
   */
  today: ReadValueTodaySchema.nullable().optional(),
})
export type ReadValueResult = z.infer<typeof ReadValueResultSchema>

/** Why the hub-wide widget library did not take or drop a design. */
export const WidgetLibraryRefusalSchema = z.enum([
  /** The library already holds its bound (`WIDGET_LIBRARY_MAX`). */
  'limit',
  /** No entry has this id. */
  'not-found',
  /** The entry is another user's and the caller is not an administrator. */
  'not-author',
  /** The caller is not an enabled user, or the library could not be read or written now. */
  'unavailable',
  /** The tree is deeper than `WIDGET_MAX_DEPTH`. */
  'too-deep',
  /** The tree holds more than `WIDGET_MAX_NODES` nodes. */
  'too-many-nodes',
  /** A list asks for more than `WIDGET_MAX_LIST_LIMIT` rows. */
  'list-limit',
  /** A grid asks for more than `WIDGET_MAX_GRID_COLS` columns. */
  'grid-cols',
])
export type WidgetLibraryRefusal = z.infer<typeof WidgetLibraryRefusalSchema>

export const WidgetLibraryListResultSchema = z.object({
  /** Newest first. */
  entries: z.array(SharedWidgetDesignSchema),
  /** The bound a publish is refused over. */
  max: z.number().int().positive(),
})
export type WidgetLibraryListResult = z.infer<typeof WidgetLibraryListResultSchema>

export const WidgetLibraryResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), entry: SharedWidgetDesignSchema }),
  z.object({ status: z.literal('refused'), reason: WidgetLibraryRefusalSchema }),
])
export type WidgetLibraryResult = z.infer<typeof WidgetLibraryResultSchema>

/** How many widgets one `resolveWidgets` takes; a page with more asks again. */
export const RESOLVE_WIDGETS_MAX = 64

/** `null` = as many as the number needs. */
const DecimalsSchema = NonNegativeInt.nullable()

export const ResolveWidgetItemSchema = z.object({
  widgetId: NonEmptyString.max(64),
  widget: z.enum(['auto-list', 'computed-value']),
  /**
   * The widget's `config`, or a draft of it. Judged by the provider, so one that does not fit
   * answers `invalid` for that widget and the others are worked out.
   */
  config: z.unknown(),
})
export type ResolveWidgetItem = z.infer<typeof ResolveWidgetItemSchema>

/**
 * `mixed` = the devices do not measure the same thing; `unknown` = what one of them measures is not
 * known, so it is put together with no other.
 */
export const WidgetValueReasonSchema = z.enum(['unread', 'formula', 'mixed', 'unknown'])
export type WidgetValueReason = z.infer<typeof WidgetValueReasonSchema>

/** Every count is of the devices the CALLER sees; nothing tells that there are others. */
export const ResolvedWidgetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('list'),
    widgetId: z.string(),
    /** In the order of the list, cut to its limit. */
    rows: z.array(
      z.object({
        deviceId: DeviceIdSchema,
        room: z.string().nullable(),
        /** What the rule compared, in `unit`; `null` for on or off, and when it was not read. */
        value: z.number().nullable(),
      }),
    ),
    /** `''` = the rows have no number. */
    unit: z.string(),
    /** `null` = as many as the number needs. */
    decimals: DecimalsSchema,
    /** How many match, those cut away included. */
    matched: NonNegativeInt,
    /** How many devices the rule is about. */
    checked: NonNegativeInt,
    /** How many of them gave no answer: with one, an empty list is not "nothing". */
    unread: NonNegativeInt,
  }),
  z.object({
    kind: z.literal('value'),
    widgetId: z.string(),
    /** In `unit`; `null` = there is none (see `reason`), never 0. */
    value: z.number().nullable(),
    /** `''` = none. */
    unit: z.string(),
    /** The one its thresholds are kept in; `''` = none, or no reading says what it measures. */
    baseUnit: z.string(),
    /** `null` = as many as the number needs. */
    decimals: DecimalsSchema,
    tone: ComputedToneSchema,
    /** It is made of `used` readings out of `total`. A device the caller does not see is not used. */
    used: NonNegativeInt,
    total: NonNegativeInt,
    reason: WidgetValueReasonSchema.optional(),
  }),
  z.object({ kind: z.literal('invalid'), widgetId: z.string(), message: z.string() }),
])
export type ResolvedWidget = z.infer<typeof ResolvedWidgetSchema>

export const ResolveWidgetsResultSchema = z.discriminatedUnion('unchanged', [
  z.object({
    unchanged: z.literal(false),
    widgets: z.array(ResolvedWidgetSchema),
    /** The devices the caller sees whose change can change an answer. */
    watch: z.array(DeviceIdSchema),
    revision: z.string(),
  }),
  z.object({ unchanged: z.literal(true) }),
])
export type ResolveWidgetsResult = z.infer<typeof ResolveWidgetsResultSchema>

const localeField = LocaleSchema.optional()
/** The bound on the rows of one family or list. */
const rowsLimitField = z.number().int().min(1).max(SYSTEM_WIDGET_ROWS_MAX).optional()

export const deviceTilesCapability = {
  name: 'device-tiles',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** The tiles of many devices in one call, in request order. */
    getTiles: method(
      z.object({
        deviceIds: z.array(DeviceIdSchema).max(DEVICE_TILES_BATCH_MAX),
        ifChangedSince: TilesChangedSinceSchema,
        /**
         * The caller's own choices (planning#1543). Field by field: the caller's when the device
         * offers that key now, else the stored choice, else automatic; never an error. A value is drawn
         * also on a tile that is view-only for the caller. A primary control they may not run is dropped,
         * so it never takes away one they may. An entry for a device not asked for, or not visible, is
         * ignored, and so is every entry of a share link. The revision covers what was sent.
         */
        choices: ownTileChoices(DEVICE_TILES_BATCH_MAX),
        locale: localeField,
      }),
      DeviceTilesBatchResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /**
     * The values a widget binds, in one call: per item the number, text or flag in the base unit
     * of its quantity, and the unit and precision to show it in (the device's display setting,
     * else its role's defaults, else the metric default). Same visibility as `getTiles`.
     */
    readValues: method(
      z.object({ items: z.array(ReadValueItemSchema).max(WIDGET_VALUE_BATCH_MAX) }),
      z.object({ items: z.array(ReadValueResultSchema) }),
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /**
     * What the automatic lists and computed values of a dashboard page show now, in one call and in
     * request order. Judged on what the caller sees: a rule and a value give access to nothing. The
     * rows of a list are drawn from `getTiles`. Ask again when a device of `watch` changes.
     */
    resolveWidgets: method(
      z.object({
        items: z.array(ResolveWidgetItemSchema).max(RESOLVE_WIDGETS_MAX),
        ifChangedSince: TilesChangedSinceSchema,
        locale: localeField,
      }),
      ResolveWidgetsResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /**
     * What needs a hand among the devices the caller sees: low batteries, low or full consumables
     * (one row each) and devices offline, by the rules the system notifications use. Answered from
     * state the hub holds: no device is asked. A family that could not be read is `unread` alone.
     */
    getDeviceAttention: method(
      z.object({
        /** Absent = all three. */
        families: z.array(DeviceAttentionFamilyIdSchema).min(1).max(3).optional(),
        /** Low at or below this; absent = the threshold of the system notifications. */
        batteryPercent: z.number().int().min(1).max(99).optional(),
        limit: rowsLimitField,
        locale: localeField,
      }),
      DeviceAttentionSchema,
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /**
     * The system at a glance: the three families of `getDeviceAttention`, nodes down, updates
     * waiting, disks nearly full. Each part is fine, a number with its worst names, or not known.
     * Only an administrator is answered: the provider reads the role of the caller now.
     */
    getSystemSummary: method(z.object({ locale: localeField }), SystemSummarySchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** The nodes with their processor and memory, and the video analysis. Administrators only. */
    getClusterSummary: method(z.object({}), ClusterSummarySchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** Which cameras record, the days each one keeps, and the space. Administrators only. */
    getRecordingSummary: method(z.object({ limit: rowsLimitField }), RecordingSummarySchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /**
     * The whole hero of one device — facts, badges, every row and its controls — for a detail
     * screen of a small surface. Same visibility and view-only rules as `getTiles`.
     */
    getDetail: method(
      z.object({
        deviceId: DeviceIdSchema,
        ifChangedSince: TilesChangedSinceSchema,
        /**
         * The `choiceFrom` of the tile the person acted on (a tile that stands in for a container):
         * the call and the detail use the same stored choice as that tile. Absent = the device's own.
         */
        choiceFrom: DeviceIdSchema.optional(),
        /** The caller's own choice for this device, as `choices` of `getTiles`; wins over `choiceFrom`'s. */
        choice: TileChoiceSchema.optional(),
        locale: localeField,
      }),
      DeviceDetailResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /**
     * The design of each requested device at every level (S / M / L / Row), in the caller's language,
     * with the commands and controls its buttons bind. Same visibility and view-only rules as
     * `getDetail`: a device the caller may not see is `unavailable`, one whose read failed is `failed`, one it may see but not act on is
     * drawn with no actions. `known` maps a device id to the `designVersion` the client holds.
     * `choiceFrom` maps a device id to the `choiceFrom` of the tile it is drawn beside (a tile that
     * stands in for a container): the design, its version and the commands follow that container's choice.
     */
    getDeviceDesigns: method(
      z.object({
        deviceIds: z.array(DeviceIdSchema).min(1).max(DEVICE_DESIGNS_BATCH_MAX),
        known: z.record(z.string(), z.string().max(64)).optional(),
        choiceFrom: z.record(z.string(), DeviceIdSchema).optional(),
        /** As `choices` of `getTiles`. The `designVersion` follows the choice that was applied. */
        choices: ownTileChoices(DEVICE_DESIGNS_BATCH_MAX),
        locale: localeField,
      }),
      DeviceDesignsResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /**
     * What a picker needs to choose a device's primary value and controls: the stored choice (and
     * which of its keys no longer exist), the candidate values (label + what each reads now), the
     * candidate controls (label + kind toggle / stepper / modes, and which slot each may take) and
     * what the automatic rules pick now. A container shown as its primary child answers from that
     * child. Administrators only.
     *
     * See planning#1420.
     */
    getTileChoice: method(
      z.object({ deviceId: DeviceIdSchema, locale: localeField }),
      TileChoiceOptionsSchema.nullable(),
      { auth: 'admin', kind: 'query', caller: 'required' },
    ),
    /**
     * The candidates a person picks their OWN value and controls from: the answer of
     * `getTileChoice` at the caller's own level, for any device they may see, `null` otherwise.
     * Every value is listed; a control only when the caller may run it, and none when the tile is
     * view-only for them, also in `automatic`. What applies WITHOUT an own choice is, per field,
     * `stored` unless its key is in `stale`, else `automatic`; the labels are in `values` and
     * `controls`. `stored` is the household's, so it may name a control that is not in `controls`:
     * one this caller may not run. The person's choice is kept by the app and sent on each read;
     * the hub stores nothing.
     *
     * See planning#1543.
     */
    getOwnTileChoiceOptions: method(
      z.object({ deviceId: DeviceIdSchema, locale: localeField }),
      TileChoiceOptionsSchema.nullable(),
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /**
     * Change the choice. Each field given replaces its own; `null` resets that field to automatic;
     * the others stay. Every key is checked against the CURRENT candidates and an unknown one is
     * refused by name. A tile that is not changed by the call is not touched. Answers the options as
     * `getTileChoice` would after the write. Operator-only.
     */
    setTileChoice: method(
      z.object({ deviceId: DeviceIdSchema, choice: TileChoicePatchSchema, locale: localeField }),
      TileChoiceOptionsSchema,
      { auth: 'admin', kind: 'mutation', caller: 'required' },
    ),
    /**
     * The tiles a camera shows in its notification: the linked actions then the linked
     * devices, in stored order. `notification` is on each tile only with `includeHidden`.
     */
    getCameraTiles: method(
      z.object({
        deviceId: DeviceIdSchema,
        includeHidden: z.boolean().optional(),
        ifChangedSince: TilesChangedSinceSchema,
        locale: localeField,
      }),
      DeviceTilesResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /** The cameras, the other devices and the rooms the caller may see, as ids. */
    listSections: method(z.object({}), TileSectionsSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** Run one action of a tile as the caller. `deviceId` is the tile's `authority`. */
    run: method(
      z.object({
        deviceId: DeviceIdSchema,
        ref: TileRefSchema,
        action: z.union([TileActionIdSchema, TileValueActionIdSchema]),
        /** The level, speed, position, setpoint or mode of a value action. */
        value: z.union([z.number(), z.string()]).optional(),
        /**
         * The phone was unlocked when the person tapped. A device credential's call to a
         * tile that says `guarded` is refused `phone-locked` unless this is true.
         */
        unlocked: z.boolean().optional(),
        /**
         * The `choiceFrom` of the tile the person acted on (a tile that stands in for a container):
         * the call and the detail use the same stored choice as that tile. Absent = the device's own.
         */
        choiceFrom: DeviceIdSchema.optional(),
        /**
         * The caller's own choice the tile was drawn with (`choices` of `getTiles`): the action is looked
         * up on, and the answered tile drawn with, that same choice. So it can make available an action
         * the stored choice leaves out, never one the caller may not run: what they see, their right to
         * run it and the phone lock are judged the same with it. Ignored for a linked action and for a
         * share link.
         */
        choice: TileChoiceSchema.optional(),
        locale: localeField,
      }),
      TileRunResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'mutation', caller: 'required' },
    ),
    /**
     * Run one control of a device's DETAIL (`getDetail`) as the caller: same guards, same
     * refusals as `run`. A toggle takes `on` / `off`, a slider or number a number, a picker or
     * text a string.
     */
    runControl: method(
      z.object({
        deviceId: DeviceIdSchema,
        controlId: z.string().min(1),
        value: z.union([z.number(), z.string()]).optional(),
        /** As for `run`: a device credential's call on a guarded device needs `true`. */
        unlocked: z.boolean().optional(),
        /**
         * The `choiceFrom` of the tile the person acted on (a tile that stands in for a container):
         * the call and the detail use the same stored choice as that tile. Absent = the device's own.
         */
        choiceFrom: DeviceIdSchema.optional(),
        /**
         * The caller's own choice the tile was drawn with (`choices` of `getTiles`): only the answered
         * tile follows it, the control runs the same without it. Ignored for a share link.
         */
        choice: TileChoiceSchema.optional(),
        locale: localeField,
      }),
      TileRunResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'mutation', caller: 'required' },
    ),
    /**
     * The widget designs users shared with everyone on this hub, newest first: data only. Importing
     * one makes a COPY among the recipient's own widgets; the devices it names are then read with
     * the recipient's own access, as for any design.
     *
     * See planning#1388.
     */
    listSharedDesigns: method(z.object({}), WidgetLibraryListResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /**
     * The hub's built-in designs a user starts a widget from: ordinary widget designs, each with
     * its `presetId` and named in `locale` (English when the language has none). Presets that read
     * the cluster (`node-metric`, `pipeline`) are offered to administrators only. A device with id
     * 0 is a placeholder for the editor to fill.
     *
     * See planning#1399.
     */
    listPresets: method(
      z.object({ locale: localeField }),
      z.object({ presets: z.array(WidgetDesignSchema) }),
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /**
     * Share a design with the system. With `replaceId` the entry of that id takes the design
     * instead (author or administrator only); without it a new entry is added, refused `limit`
     * when the library is full.
     */
    publishDesign: method(
      z.object({ design: WidgetDesignSchema, replaceId: z.string().min(1).max(64).optional() }),
      WidgetLibraryResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'mutation', caller: 'required' },
    ),
    /** Take a design out of the library: its author or an administrator. Copies already imported stay. */
    unpublishDesign: method(
      z.object({ id: z.string().min(1).max(64) }),
      WidgetLibraryResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'mutation', caller: 'required' },
    ),
    /**
     * The caller's own grid presets; another user's are never listed.
     *
     * See planning#1431.
     */
    listGridPresets: method(z.object({}), GridPresetListResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /**
     * One of the caller's presets. `null` ONLY when it was deleted or is not the caller's; a read
     * that failed is an error, never `null`, so a widget keeps its last layout.
     */
    getGridPreset: method(z.object({ id: GridPresetIdSchema }), GridPresetGetResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /**
     * Create (no `id`: the hub mints `grp_` + 22 base64url) or replace the whole record (`id`). A
     * replace whose `version` is not the stored one is refused `stale`; the version rises on every
     * save. Refused too: `limit` (32 presets), `not-found`, and a body that breaks the grid
     * (`slot-out-of-range`, `span-misaligned`, `overlap`, `duplicate-device`), and a save that ADDS
     * a cell (a device not in the stored version) naming a device the caller cannot view:
     * `device-not-visible`, with the `slot` of that cell. A device already in the stored version
     * that has since become invisible is never refused and stays in its cell (`getDeviceDesigns`
     * answers it `unavailable`). A failure to read or write the store is a thrown error, never a
     * refusal.
     */
    saveGridPreset: method(
      z.object({ preset: GridPresetInputSchema }),
      GridPresetSaveResultSchema,
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'mutation',
        caller: 'required',
      },
    ),
    /** Delete one of the caller's presets; `deleted` is false when it was not theirs or is gone. */
    deleteGridPreset: method(z.object({ id: GridPresetIdSchema }), GridPresetDeleteResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      caller: 'required',
    }),
  },
  vocabulary: {
    notOperatorFacing:
      'what a small surface draws and taps (notification, watch, widget): a person taps it, it is not an automation step',
  },
} as const satisfies CapabilityDefinition

export type IDeviceTilesProvider = InferProvider<typeof deviceTilesCapability>
